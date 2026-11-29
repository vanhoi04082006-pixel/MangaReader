// =============================================================
// PostgREST shim — HTTP server (Bun)
//
// Mô phỏng subset PostgREST mà MangaReader dùng (supabase-js):
//   GET/HEAD /rest/v1/:table?select=...&col=eq.v&or=(..)&order=..&limit&offset
//   POST   /rest/v1/:table?on_conflict=a,b   (insert / upsert)
//   PATCH  /rest/v1/:table?col=eq.v          (update)
//   DELETE /rest/v1/:table?col=eq.v          (delete)
// Headers: Prefer (count=exact, return=representation|minimal,
// resolution=merge|ignore-duplicates), Accept vnd.pgrst.object+json.
// =============================================================

import { Database } from "bun:sqlite";
import { DDL, initSeed } from "./lib/schema";
import {
  parseSelect,
  splitTopLevel,
  parseFilterParam,
  parseCondition,
  buildWhere,
  queryTable,
  insertRows,
  updateRows,
  deleteRows,
  type Condition,
  type SelectSpec,
} from "./lib/engine";
import { COLUMN_TYPES, PRIMARY_KEYS, UUID_ID_TABLES } from "./lib/schema";

const PORT = 54321;
const DB_PATH = new URL("./data/pgrst.db", import.meta.url).pathname;

const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec(DDL);
initSeed(db);

// ---------------- Helpers ----------------

function coerceFilterValue(table: string, column: string, value: unknown): unknown {
  const type = COLUMN_TYPES[table]?.[column] ?? "text";
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    if (type === "text") return String(value);
    return value;
  }
  if (typeof value === "string") {
    if (type === "int") {
      const n = Number.parseInt(value, 10);
      return Number.isFinite(n) ? n : value;
    }
    if (type === "real") {
      const n = Number.parseFloat(value);
      return Number.isFinite(n) ? n : value;
    }
  }
  if (Array.isArray(value)) return value.map((v) => coerceFilterValue(table, column, v));
  return value;
}

function collectConditions(table: string, params: URLSearchParams): { conds: Condition[]; error?: string } {
  const conds: Condition[] = [];
  const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "or", "and", "columns", "apikey"]);
  for (const [key, value] of params.entries()) {
    if (RESERVED.has(key)) continue;
    const cond = parseFilterParam(key, value);
    if (!cond) continue;
    conds.push({ ...cond, value: coerceFilterValue(table, cond.column, cond.value) });
  }
  // or=(c1,c2,...) — OR các điều kiện con
  const orRaw = params.get("or");
  if (orRaw) {
    const inner = orRaw.replace(/^\(/, "").replace(/\)$/, "");
    const parts = splitTopLevel(inner);
    const orConds: Condition[] = [];
    for (const p of parts) {
      const cond = parseCondition(p);
      if (!cond) return { conds, error: `Không parse được điều kiện or: ${p}` };
      orConds.push({ ...cond, value: coerceFilterValue(table, cond.column, cond.value) });
    }
    if (orConds.length > 0) {
      // Build OR clause — lưu qua cấu trúc đặc biệt
      conds.push({ column: "__or__", op: "eq", value: orConds });
    }
  }
  return { conds };
}

// Mở rộng buildWhere để xử lý __or__ marker
type AnyCondition = Condition & { value: unknown };
function buildWhereExtended(conditions: Condition[]) {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const simple: Condition[] = [];
  for (const c of conditions) {
    if ((c as AnyCondition).column === "__or__") {
      const orConds = (c.value as Condition[]) ?? [];
      const orClauses: string[] = [];
      const orParams: unknown[] = [];
      for (const oc of orConds) {
        const w = buildWhere([oc]);
        if (w.sql) {
          orClauses.push(w.sql.replace(/^WHERE /, "(") + ")");
          orParams.push(...w.params);
        }
      }
      if (orClauses.length > 0) {
        clauses.push("(" + orClauses.join(" OR ").replace(/^\((.*)\)$/, "$1") + ")");
        // Ghép lại: mỗi orClause đã wrap riêng -> join với OR
        clauses[clauses.length - 1] = orClauses.join(" OR ");
        params.push(...orParams);
      }
    } else {
      simple.push(c);
    }
  }
  const w = buildWhere(simple);
  clauses.unshift(w.sql ? w.sql.replace(/^WHERE /, "") : "");
  params.unshift(...w.params);
  const sql = clauses.filter(Boolean).join(" AND ");
  return { sql: sql ? `WHERE ${sql}` : "", params };
}

function parseOrder(table: string, raw: string | null): string | null {
  if (!raw) return null;
  const parts = splitTopLevel(raw);
  const out: string[] = [];
  for (const part of parts) {
    // col.asc.desc | col.desc | col.asc.nullslast
    const segs = part.split(".");
    if (segs.length < 1) continue;
    const col = segs[0];
    const dir = segs[1] === "desc" ? "DESC" : "ASC";
    const nulls = segs[2] === "nullsfirst" ? "NULLS FIRST" : segs[2] === "nullslast" ? "NULLS LAST" : "";
    const type = COLUMN_TYPES[table]?.[col];
    const colExpr = type === "text" ? `"${col}"` : `"${col}"`;
    out.push(`${colExpr} ${dir} ${nulls}`.trim());
  }
  return out.length ? out.join(", ") : null;
}

function jsonError(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function uniqueViolation(): Response {
  return jsonError(409, {
    code: "23505",
    message: 'duplicate key value violates unique constraint',
    details: "Key already exists.",
    hint: null,
  });
}

// ---------------- Request handler ----------------

const server = Bun.serve({
  port: PORT,
  // Chỉ lắng nghe loopback — service dev nội bộ, không expose ra ngoài
  hostname: "127.0.0.1",
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (!path.startsWith("/rest/v1/")) {
      // Supabase client health probe endpoints — trả 200 đơn giản
      if (path === "/rest/v1/" || path === "/") return new Response("{}", { headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    }

    const table = path.slice("/rest/v1/".length).split("/")[0];
    if (!COLUMN_TYPES[table]) {
      return jsonError(404, { message: `relation "${table}" does not exist`, code: "42P01" });
    }

    const params = url.searchParams;
    const preferRaw = req.headers.get("prefer") ?? "";
    const prefer = preferRaw.split(",").map((s) => s.trim());
    const wantsCount = prefer.some((p) => p.startsWith("count="));
    const wantsRepresentation = prefer.includes("return=representation");
    const mergeDuplicates = prefer.includes("resolution=merge-duplicates");
    const ignoreDuplicates = prefer.includes("resolution=ignore-duplicates");
    const objectAccept = (req.headers.get("accept") ?? "").includes("application/vnd.pgrst.object+json");

    const method = req.method.toUpperCase();

    try {
      // ---------- SELECT (GET/HEAD) ----------
      if (method === "GET" || method === "HEAD") {
        const selectRaw = params.get("select") ?? "*";
        const spec: SelectSpec = parseSelect(selectRaw);
        const { conds, error } = collectConditions(table, params);
        if (error) return jsonError(400, { message: error });
        const where = buildWhereExtended(conds);
        const order = parseOrder(table, params.get("order"));
        const limit = params.has("limit") ? Math.max(0, Number.parseInt(params.get("limit")!, 10)) : null;
        const offset = params.has("offset") ? Math.max(0, Number.parseInt(params.get("offset")!, 10)) : null;

        const rows = queryTable(db, table, spec, where, order, limit, offset);

        // Tổng số row (không limit/offset) khi yêu cầu count
        let total: number | null = null;
        if (wantsCount) {
          const countWhere = buildWhereExtended(conds);
          const r = db
            .prepare(`SELECT COUNT(*) AS n FROM "${table}" ${countWhere.sql}`)
            .get(...countWhere.params) as { n: number };
          total = r.n;
        }

        const start = offset ?? 0;
        const end = rows.length > 0 ? start + rows.length - 1 : start;
        const contentRange = total !== null ? `${rows.length > 0 ? `${start}-${end}` : "*"} / ${total}`.replace(" / ", "/") : undefined;

        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (contentRange) headers["Content-Range"] = contentRange;

        if (objectAccept) {
          if (rows.length !== 1) {
            return jsonError(406, {
              code: "PGRST116",
              message: "JSON object requested, multiple (or no) rows returned",
              details: `Results contain ${rows.length} rows, application/vnd.pgrst.object+json requires 1 row`,
              hint: null,
            });
          }
          if (method === "HEAD") return new Response(null, { status: 200, headers });
          return new Response(JSON.stringify(rows[0]), { status: 200, headers });
        }

        if (method === "HEAD") return new Response(null, { status: 200, headers });
        return new Response(JSON.stringify(rows), { status: 200, headers });
      }

      // ---------- INSERT / UPSERT (POST) ----------
      if (method === "POST") {
        const bodyText = await req.text();
        let payload: unknown;
        try {
          payload = JSON.parse(bodyText);
        } catch {
          return jsonError(400, { message: "Invalid JSON body" });
        }
        const rows: Array<Record<string, unknown>> = Array.isArray(payload) ? payload : [payload];
        if (rows.length === 0) {
          return new Response(JSON.stringify([]), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }

        const onConflictParam = params.get("on_conflict");
        const onConflict = onConflictParam
          ? onConflictParam.split(",").map((s) => s.replace(/"/g, "").trim())
          : null;

        try {
          insertRows(db, table, rows, { onConflict, mergeDuplicates, ignoreDuplicates });
        } catch (err) {
          const msg = String((err as Error)?.message ?? "");
          if (msg.includes("UNIQUE constraint failed")) {
            return uniqueViolation();
          }
          if (msg.includes("FOREIGN KEY constraint failed")) {
            return jsonError(409, {
              code: "23503",
              message: "insert or update on table violates foreign key constraint",
              details: msg,
              hint: null,
            });
          }
          throw err;
        }

        if (!wantsRepresentation) {
          return new Response(null, { status: 201 });
        }

        // Representation: đọc lại các row vừa ghi theo key conflict
        const keyCols = onConflict ?? PRIMARY_KEYS[table] ?? ["id"];
        const result: Array<Record<string, unknown>> = [];
        for (const row of rows) {
          const conds: Condition[] = keyCols
            .filter((c) => row[c] !== undefined)
            .map((c) => ({ column: c, op: "eq" as const, value: row[c] }));
          const w = buildWhereExtended(conds);
          const back = queryTable(db, table, parseSelect("*"), w, null, null, null);
          if (back[0]) result.push(back[0]);
        }
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (objectAccept && result.length === 1) {
          return new Response(JSON.stringify(result[0]), { status: 201, headers });
        }
        return new Response(JSON.stringify(result), { status: 201, headers });
      }

      // ---------- UPDATE (PATCH) ----------
      if (method === "PATCH") {
        const bodyText = await req.text();
        let patch: Record<string, unknown>;
        try {
          patch = JSON.parse(bodyText) as Record<string, unknown>;
        } catch {
          return jsonError(400, { message: "Invalid JSON body" });
        }
        const { conds } = collectConditions(table, params);
        const where = buildWhereExtended(conds);

        let before: Array<Record<string, unknown>> = [];
        if (wantsRepresentation) {
          before = queryTable(db, table, parseSelect("*"), where, null, null, null);
        }
        const { changed } = updateRows(db, table, patch, where);
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (wantsCount) {
          headers["Content-Range"] = changed > 0 ? `0-${changed - 1}/${changed}` : `*/${changed}`;
        }
        if (!wantsRepresentation) {
          return new Response(null, { status: 204, headers });
        }
        // Đọc lại sau update
        const after = queryTable(db, table, parseSelect("*"), where, null, null, null);
        return new Response(JSON.stringify(after.length ? after : before), {
          status: 200,
          headers,
        });
      }

      // ---------- DELETE ----------
      if (method === "DELETE") {
        const { conds } = collectConditions(table, params);
        const where = buildWhereExtended(conds);
        let deleted: Array<Record<string, unknown>> = [];
        if (wantsRepresentation) {
          deleted = queryTable(db, table, parseSelect("*"), where, null, null, null);
        }
        const changed = deleteRows(db, table, where);
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (wantsCount) {
          headers["Content-Range"] = changed > 0 ? `0-${changed - 1}/${changed}` : `*/${changed}`;
        }
        if (!wantsRepresentation) {
          return new Response(null, { status: 204, headers });
        }
        return new Response(JSON.stringify(deleted), {
          status: 200,
          headers,
        });
      }

      return new Response("Method Not Allowed", { status: 405 });
    } catch (err) {
      console.error(`[pgrst-shim] ${method} ${table} error:`, err);
      return jsonError(500, { message: String((err as Error)?.message ?? "Internal error") });
    }
  },
});

console.log(`[pgrst-shim] PostgREST-compatible server on http://localhost:${server.port} (SQLite: ${DB_PATH})`);
