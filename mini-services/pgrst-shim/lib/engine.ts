// =============================================================
// PostgREST query engine (SQLite) — select parsing, filters,
// embedding, order/limit/offset, upsert.
// =============================================================

import type { Database } from "bun:sqlite";
import { FOREIGN_KEYS, PRIMARY_KEYS, UUID_ID_TABLES } from "./schema";

export interface FieldSpec {
  /** Tên cột hiển thị (alias nếu có). */
  key: string;
  /** Cột thật hoặc null khi là embed. */
  column: string | null;
  /** Embed: bảng tham chiếu + sub-select spec. */
  embed?: { table: string; fields: SelectSpec };
}

export interface SelectSpec {
  all: boolean;
  fields: FieldSpec[];
}

/** Tách chuỗi theo dấu phẩy ở độ sâu ngoặc 0. */
export function splitTopLevel(input: string, sep = ","): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of input) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === sep && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Đệ quy parse select spec: "*, genres:manga_genres(genre:genres(name))". */
export function parseSelect(raw: string): SelectSpec {
  const spec: SelectSpec = { all: false, fields: [] };
  const parts = splitTopLevel(raw);
  for (const part of parts) {
    if (part === "*") {
      spec.all = true;
      continue;
    }
    // field có thể: alias:target(args) | target(args) | column
    const parse = (input: string, keyPrefix?: string): void => {
      // Tách alias
      let alias: string | undefined;
      let rest = input;
      const colon = indexOfTopLevel(rest, ":");
      if (colon !== -1) {
        alias = rest.slice(0, colon).trim();
        rest = rest.slice(colon + 1).trim();
      }
      // Tách (...)
      const open = rest.indexOf("(");
      const close = rest.lastIndexOf(")");
      if (open !== -1 && close > open) {
        const target = rest.slice(0, open).trim();
        const inner = rest.slice(open + 1, close);
        spec.fields.push({
          key: alias ?? target,
          column: null,
          embed: { table: target, fields: parseSelect(inner) },
        });
        void keyPrefix;
      } else {
        spec.fields.push({ key: alias ?? rest, column: rest, embed: undefined });
      }
    };
    parse(part);
  }
  return spec;
}

function indexOfTopLevel(input: string, needle: string): number {
  let depth = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === needle && depth === 0) return i;
  }
  return -1;
}

// ---------------- Filters ----------------

export interface Condition {
  column: string;
  op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like" | "ilike" | "is" | "in";
  value: unknown;
}

function parseValue(raw: string): unknown {
  if (raw === "null") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  // chuỗi được bọc trong "...": strip quote
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1);
  }
  const num = Number(raw);
  // ISO date / UUID / text không phải số hợp lệ -> giữ nguyên chuỗi
  if (raw !== "" && Number.isFinite(num)) return num;
  return raw;
}

/** Parse op+value từ chuỗi "op.value" (value có thể chứa dấu chấm). */
function parseOpValue(rest: string): { op: Condition["op"]; valueRaw: string } | null {
  const KNOWN = ["eq", "neq", "gte", "gt", "lte", "lt", "like", "ilike", "is", "in"];
  // Thử op dài nhất trước để tránh trùng (gte trước gt...)
  for (const k of KNOWN) {
    if (rest.startsWith(`${k}.`)) {
      return { op: k as Condition["op"], valueRaw: rest.slice(k.length + 1) };
    }
  }
  return null;
}

/** Filter param dạng key=op.value — column chính là key. */
export function parseFilterParam(key: string, value: string): Condition | null {
  const parsed = parseOpValue(value);
  if (!parsed) return null;
  if (parsed.op === "in") {
    const inner = parsed.valueRaw.replace(/^\(/, "").replace(/\)$/, "");
    const values = splitTopLevel(inner).map((v) => parseValue(v.trim()));
    return { column: key, op: "in", value: values };
  }
  return { column: key, op: parsed.op, value: parseValue(parsed.valueRaw) };
}

/** Điều kiện bên trong or=(...) — dạng "col.op.value". */
export function parseCondition(raw: string): Condition | null {
  const dot = raw.indexOf(".");
  if (dot === -1) return null;
  const column = raw.slice(0, dot).trim();
  const rest = raw.slice(dot + 1);
  const parsed = parseOpValue(rest);
  if (!parsed) return null;
  if (parsed.op === "in") {
    const inner = parsed.valueRaw.replace(/^\(/, "").replace(/\)$/, "");
    const values = splitTopLevel(inner).map((v) => parseValue(v.trim()));
    return { column, op: "in", value: values };
  }
  return { column, op: parsed.op, value: parseValue(parsed.valueRaw) };
}

export interface WhereClause {
  sql: string;
  params: unknown[];
}

/** Build WHERE cho danh sách điều kiện AND (hỗ trợ or=(...) lồng nhau). */
export function buildWhere(conditions: Condition[]): WhereClause {
  const clauses: string[] = [];
  const params: unknown[] = [];
  for (const c of conditions) {
    switch (c.op) {
      case "eq":
        if (c.value === null) clauses.push(`"${c.column}" IS NULL`);
        else {
          clauses.push(`"${c.column}" = ?`);
          params.push(c.value);
        }
        break;
      case "neq":
        if (c.value === null) clauses.push(`"${c.column}" IS NOT NULL`);
        else {
          clauses.push(`"${c.column}" != ?`);
          params.push(c.value);
        }
        break;
      case "gt":
        clauses.push(`"${c.column}" > ?`);
        params.push(c.value);
        break;
      case "gte":
        clauses.push(`"${c.column}" >= ?`);
        params.push(c.value);
        break;
      case "lt":
        clauses.push(`"${c.column}" < ?`);
        params.push(c.value);
        break;
      case "lte":
        clauses.push(`"${c.column}" <= ?`);
        params.push(c.value);
        break;
      case "like":
      case "ilike": {
        // PostgREST ilike: * = wildcard %. SQLite LIKE case-insensitive ASCII.
        const pattern = String(c.value ?? "").replace(/\*/g, "%");
        clauses.push(`lower("${c.column}") LIKE lower(?)`);
        params.push(pattern);
        break;
      }
      case "is":
        if (c.value === null) clauses.push(`"${c.column}" IS NULL`);
        else {
          clauses.push(`"${c.column}" = ?`);
          params.push(c.value);
        }
        break;
      case "in": {
        const values = (c.value as unknown[]) ?? [];
        if (values.length === 0) {
          // col=in.() — không match gì (PostgREST trả 0 row)
          clauses.push("1 = 0");
        } else {
          const ph = values.map(() => "?").join(", ");
          clauses.push(`"${c.column}" IN (${ph})`);
          params.push(...values);
        }
        break;
      }
    }
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

// ---------------- Row hydration (embed) ----------------

interface Relation {
  /** Bảng con có FK -> bảng cha (one-to-many → array) */
  childTable?: { table: string; fkCol: string; parentCol: string };
  /** Bảng cha mà bảng hiện tại trỏ tới (many-to-one → object) */
  parentTable?: { table: string; fkCol: string; parentCol: string };
}

function relationFor(fromTable: string, targetTable: string): Relation | null {
  // Bảng con có FK trỏ về fromTable → embed array
  for (const [table, fks] of Object.entries(FOREIGN_KEYS)) {
    if (table !== targetTable) continue;
    for (const fk of fks) {
      if (fk.refTable === fromTable) {
        return { childTable: { table, fkCol: fk.col, parentCol: fk.refCol } };
      }
    }
  }
  // Bảng hiện tại có FK trỏ tới targetTable → embed object
  for (const fk of FOREIGN_KEYS[fromTable] ?? []) {
    if (fk.refTable === targetTable) {
      return { parentTable: { table: targetTable, fkCol: fk.col, parentCol: fk.refCol } };
    }
  }
  return null;
}

function selectColumnsSql(spec: SelectSpec): string {
  return spec.all ? "*" : spec.fields.filter((f) => f.column).map((f) => `"${f.column}"`).join(", ") || "*";
}

/**
 * Truy vấn bảng + embed theo spec. Trả về các row phẳng đã gắn quan hệ.
 */
export function queryTable(
  db: Database,
  table: string,
  spec: SelectSpec,
  where: WhereClause,
  order: string | null,
  limit: number | null,
  offset: number | null
): Array<Record<string, unknown>> {
  const baseCols = selectColumnsSql(spec);
  const orderSql = order ? `ORDER BY ${order}` : "";
  const limitSql = limit !== null ? `LIMIT ${limit}` : "";
  const offsetSql = offset !== null && offset > 0 ? `OFFSET ${offset}` : "";
  const rows = db
    .prepare(`SELECT ${baseCols} FROM "${table}" ${where.sql} ${orderSql} ${limitSql} ${offsetSql}`.trim())
    .all(...where.params) as Array<Record<string, unknown>>;

  // Embeds
  const embeds = spec.fields.filter((f) => f.embed) as Array<FieldSpec & { embed: { table: string; fields: SelectSpec } }>;
  for (const field of embeds) {
    const rel = relationFor(table, field.embed.table);
    if (!rel) continue;
    const isCountOnly =
      field.embed.fields.fields.length === 1 && field.embed.fields.fields[0].column === "count" && !field.embed.fields.fields[0].embed;

    if (isCountOnly && rel.childTable) {
      // Aggregate count: manga_genres(count) → [{ count: N }]
      const childIds = rows.map((r) => r[rel.childTable!.parentCol]);
      if (childIds.length === 0) continue;
      const ph = childIds.map(() => "?").join(",");
      const countSql =
        `SELECT "${rel.childTable.fkCol}" AS parent_id, COUNT(*) AS n FROM "${rel.childTable.table}" ` +
        `WHERE "${rel.childTable.fkCol}" IN (${ph}) GROUP BY "${rel.childTable.fkCol}"`;
      const spreadIds = childIds as unknown[];
      const counts = db.prepare(countSql).all(...spreadIds) as Array<Record<string, unknown>>;
      const map = new Map<unknown, number>();
      for (const c of counts) map.set(c.parent_id, Number(c.n));
      for (const row of rows) {
        row[field.key] = [{ count: map.get(row[rel.childTable!.parentCol]) ?? 0 }];
      }
      continue;
    }

    if (rel.childTable) {
      // one-to-many → array per parent
      const parentIds = rows.map((r) => r[rel.childTable!.parentCol]);
      if (parentIds.length === 0) {
        for (const row of rows) row[field.key] = [];
        continue;
      }
      const ph = parentIds.map(() => "?").join(",");
      const children = db
        .prepare(
          `SELECT * FROM "${rel.childTable.table}" WHERE "${rel.childTable.fkCol}" IN (${ph})`
        )
        .all(...(parentIds as unknown[])) as Array<Record<string, unknown>>;
      const byParent = new Map<unknown, Array<Record<string, unknown>>>();
      for (const child of children) {
        const pid = child[rel.childTable.fkCol];
        if (!byParent.has(pid)) byParent.set(pid, []);
        byParent.get(pid)!.push(child);
      }
      for (const row of rows) {
        const childrenOfRow = (byParent.get(row[rel.childTable!.parentCol]) ?? []).map((child) =>
          hydrateEmbedded(db, child, field.embed.fields, field.embed.table)
        );
        row[field.key] = childrenOfRow;
      }
    } else if (rel.parentTable) {
      // many-to-one → object per parent FK
      const fkValues = rows.map((r) => r[rel.parentTable!.fkCol]);
      if (fkValues.length === 0) {
        for (const row of rows) row[field.key] = null;
        continue;
      }
      const ph = fkValues.map(() => "?").join(",");
      const parents = db
        .prepare(`SELECT * FROM "${rel.parentTable.table}" WHERE "${rel.parentTable.parentCol}" IN (${ph})`)
        .all(...(fkValues as unknown[])) as Array<Record<string, unknown>>;
      const byId = new Map(parents.map((p) => [p[rel.parentTable!.parentCol], p]));
      for (const row of rows) {
        const parent = byId.get(row[rel.parentTable!.fkCol]) ?? null;
        row[field.key] = parent
          ? hydrateEmbedded(db, parent, field.embed.fields, field.embed.table)
          : null;
      }
    }
  }

  // Projection: chỉ giữ lại các cột được select (đã có từ SQL) + embed keys
  return rows;
}

/** Đệ quy hydrate embed con bên trong một embed. */
function hydrateEmbedded(
  db: Database,
  row: Record<string, unknown>,
  spec: SelectSpec,
  table: string
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  const embeds = spec.fields.filter((f) => f.embed) as Array<FieldSpec & { embed: { table: string; fields: SelectSpec } }>;
  for (const field of embeds) {
    const rel = relationFor(table, field.embed.table);
    if (!rel) continue;
    if (rel.childTable) {
      const children = db
        .prepare(`SELECT * FROM "${rel.childTable.table}" WHERE "${rel.childTable.fkCol}" = ?`)
        .all(row[rel.childTable.parentCol]) as Array<Record<string, unknown>>;
      out[field.key] = children.map((c) => hydrateEmbedded(db, c, field.embed.fields, field.embed.table));
    } else if (rel.parentTable) {
      const parent = db
        .prepare(`SELECT * FROM "${rel.parentTable.table}" WHERE "${rel.parentTable.parentCol}" = ? LIMIT 1`)
        .get(row[rel.parentTable.fkCol]) as Record<string, unknown> | null;
      out[field.key] = parent
        ? hydrateEmbedded(db, parent, field.embed.fields, field.embed.table)
        : null;
    }
  }
  // Projection theo spec con (chỉ các field được yêu cầu)
  if (!spec.all && spec.fields.length > 0) {
    const projected: Record<string, unknown> = {};
    for (const f of spec.fields) {
      if (f.column && f.column in out) projected[f.column] = out[f.column];
      if (f.embed && f.key in out) projected[f.key] = out[f.key];
    }
    return projected;
  }
  return out;
}

// ---------------- Write operations ----------------

export function insertRows(
  db: Database,
  table: string,
  rows: Array<Record<string, unknown>>,
  opts: { onConflict?: string[] | null; mergeDuplicates: boolean; ignoreDuplicates: boolean }
): { inserted: number; conflictError: boolean } {
  // Gán uuid default cho bảng có id uuid_generate_v4()
  if (UUID_ID_TABLES.has(table)) {
    for (const row of rows) {
      if (row.id === undefined || row.id === null) row.id = crypto.randomUUID();
    }
  }
  const conflictCols = opts.onConflict ?? PRIMARY_KEYS[table] ?? ["id"];
  const cols = Object.keys(rows[0]);
  const placeholders = cols.map(() => "?").join(", ");
  const colList = cols.map((c) => `"${c}"`).join(", ");

  let result: { inserted: number; conflictError: boolean } = { inserted: 0, conflictError: false };
  const runOne = (row: Record<string, unknown>) => {
    const params = cols.map((c) => row[c] ?? null);
    let sql = `INSERT INTO "${table}" (${colList}) VALUES (${placeholders})`;
    if (conflictCols.length > 0 && (opts.mergeDuplicates || opts.ignoreDuplicates)) {
      const conflictList = conflictCols.map((c) => `"${c}"`).join(", ");
      if (opts.ignoreDuplicates) {
        sql += ` ON CONFLICT (${conflictList}) DO NOTHING`;
      } else {
        const updates = cols
          .filter((c) => !conflictCols.includes(c))
          .map((c) => `"${c}" = excluded."${c}"`)
          .join(", ");
        sql += updates
          ? ` ON CONFLICT (${conflictList}) DO UPDATE SET ${updates}`
          : ` ON CONFLICT (${conflictList}) DO NOTHING`;
      }
    }
    try {
      const info = db.prepare(sql).run(...params);
      result.inserted += info.changes;
    } catch (err) {
      const msg = String((err as Error)?.message ?? "");
      if (msg.includes("UNIQUE constraint failed")) {
        result.conflictError = true;
        throw err;
      }
      throw err;
    }
  };

  const tx = db.transaction(() => {
    for (const row of rows) runOne(row);
  });
  tx();
  return result;
}

export function updateRows(
  db: Database,
  table: string,
  patch: Record<string, unknown>,
  where: WhereClause
): { changed: number } {
  const cols = Object.keys(patch);
  if (cols.length === 0) return { changed: 0 };
  const sets = cols.map((c) => `"${c}" = ?`).join(", ");
  const params = cols.map((c) => patch[c] ?? null);
  const info = db.prepare(`UPDATE "${table}" SET ${sets} ${where.sql}`).run(...params, ...where.params);
  return { changed: info.changes };
}

export function deleteRows(db: Database, table: string, where: WhereClause): number {
  const info = db.prepare(`DELETE FROM "${table}" ${where.sql}`).run(...where.params);
  return info.changes;
}
