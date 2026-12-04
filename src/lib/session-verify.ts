// =============================================================
// Authoritative session verification (server-only).
//
// VAN DE: Supabase dang xuat (POST /auth/v1/logout) revoke SESSION phia
// server (dong refresh token), nhung access token JWT la stateless —
// theo tai lieu Supabase, JWT co the VAN CON HIEU LUC den khi het han
// sau khi sign-out (tuy phien ban/cau hinh GoTrue cua tung deployment).
//
// GoTrue hien dai kiem tra claim "session_id" trong JWT against bang
// auth.sessions khi goi GET /auth/v1/user — tren du an nay da chung minh
// bang thu nghiem thuc (replay sau logout -> 403 session_not_found).
// NHUNG khong the gia dinh hanh vi nay tren MOI deployment — nen
// verification UY QUYEN cho thao tac nhay cam la doc truc tiep bang
// auth.sessions (qua Prisma postgres role — KHONG qua PostgREST cong khai).
//
// Docs: https://supabase.com/docs/guides/auth/sessions
//
// Ket qua module nay tra ve (khi DATABASE_URL = PostgreSQL):
//   "active"      — session con ton tai, thuoc dung user, chua het han tuyet doi.
//   "inactive"    — session DA BI XOA (logout) / user khong khop / het han.
//   "unavailable" — khong xac minh duoc (loi DB, thieu claim, timeout) ->
//                   nguoi goi PHAI tu choi (FAIL CLOSED) — dung hop dong
//                   tai lieu cua requireAdminDestructive (api.ts).
//
// Dev tren SQLite: khong co schema auth trong SQLite -> khong the kiem tra
// auth.sessions; rely vao /auth/v1/user (da goi truoc do). Production voi
// SQLite (cau hinh sai) -> "unavailable" (fail closed).
//
// TIMEOUT: truy van auth.sessions gioi han 3 giay (Promise.race) — chan
// tinh trang thao tac pha hoai treo mai khi DB cham/khong den duoc. Qua
// timeout -> "unavailable" (fail closed, ghi log [session-verify]).
// =============================================================

import { db } from "@/lib/db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SESSION_QUERY_TIMEOUT_MS = 3_000;

export type SessionLiveness = "active" | "inactive" | "unavailable";

/**
 * Decode payload (segment 2) cua JWT — KHONG xac minh chu ky.
 * Chi dung de TRICH claim (vd session_id); danh tinh phai den tu
 * GET /auth/v1/user (da xac thuc boi Supabase) — khong tin payload nay.
 */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1]!, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Trich claim session_id (phai la UUID hop le) tu access token JWT. */
export function extractSessionId(token: string): string | null {
  const payload = decodeJwtPayload(token);
  const sid = payload?.["session_id"];
  return typeof sid === "string" && UUID_RE.test(sid) ? sid : null;
}

/** DATABASE_URL co tro toi PostgreSQL (production path) khong. */
export function usesPostgresDatabase(): boolean {
  const url = process.env["DATABASE_URL"] ?? "";
  return url.startsWith("postgresql://") || url.startsWith("postgres://");
}

interface SessionRow {
  user_id: string;
  /** GoTrue hien dai co cot nay; phien ban cu co the khong (fallback o duoi). */
  not_after: Date | string | null;
}

function judgeRow(row: SessionRow | undefined, userId: string, hasNotAfter: boolean): SessionLiveness {
  if (!row) return "inactive"; // GoTrue sign-out XOA row session -> da logout
  if (String(row.user_id).toLowerCase() !== userId.toLowerCase()) {
    return "inactive"; // session_id cua user khac — token nguy hiem, tu choi
  }
  if (hasNotAfter && row.not_after !== null && row.not_after !== undefined) {
    const expiry = new Date(row.not_after).getTime();
    if (!Number.isNaN(expiry) && expiry <= Date.now()) return "inactive";
  }
  return "active";
}

/**
 * Kiem tra uy quyen: access token co thuoc session DANG SONG khong.
 *
 * Cach an toan: truy van qua Prisma (role postgres — table owner), THAM SO
 * HOA (tagged template $queryRaw -> placeholder, khong ghep chuoi), KHONG
 * qua PostgREST cong khai. auth.sessions KHONG duoc expose cong khai.
 *
 * Ket qua loi DB / timeout / thieu claim -> "unavailable" (FAIL CLOSED)
 * — dung hop dong tai lieu: "Ket qua khong xac dinh duoc -> TU CHOI".
 * Sau deploy Vercel, chu so huu phai xac minh auth.sessions doc duoc
 * (runbook §5) — neu DATABASE_URL cau hinh dung (session pooler), truy van
 * nay hoat dong binh thuong.
 *
 * @param token    access token JWT (da duoc /auth/v1/user chap nhan truoc do)
 * @param userId   user id tra ve tu /auth/v1/user (danh tinh da xac thuc)
 */
export async function verifyActiveSession(token: string, userId: string): Promise<SessionLiveness> {
  // Khi khong dung PostgreSQL (SQLite dev) hoac khong the ket noi DB
  // (cau hinh sai): rely vao /auth/v1/user (goi truoc do boi
  // getSessionUserStrict) — GoTrue hien dai da kiem tra session_id
  // against auth.sessions server-side. Production cau hinh SQLite
  // (sai) -> fail closed.
  if (!usesPostgresDatabase()) {
    return process.env.NODE_ENV === "production" ? "unavailable" : "active";
  }

  // Trich session_id tu JWT (KHONG xac minh chu ky — danh tinh da den tu
  // /auth/v1/user). Thieu claim -> khong xac minh duoc uy quyen -> fail closed.
  const sessionId = extractSessionId(token);
  if (!sessionId) {
    console.error(
      "[session-verify] access token thieu claim session_id (GoTrue cu/cau hinh khac) — tu choi thao tac (fail closed)."
    );
    return "unavailable";
  }

  try {
    const rows = await Promise.race([
      db.$queryRaw<SessionRow[]>`select user_id, not_after from auth.sessions where id = ${sessionId}::uuid limit 1`,
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error(`auth.sessions query vuot ${SESSION_QUERY_TIMEOUT_MS}ms`)),
          SESSION_QUERY_TIMEOUT_MS
        )
      ),
    ]);
    return judgeRow(rows[0], userId, true);
  } catch (err) {
    // Loi DB (khong den duoc Postgres / schema auth khac / timeout) —
    // FAIL CLOSED theo hop dong: thao tac pha hoai bi tu choi, log ro nguyen nhan
    // de chu so huu sua cau hinh DATABASE_URL (runbook §5).
    console.error("[session-verify] khong doc duoc auth.sessions — TU CHOI (fail closed):", (err as Error)?.message);
    return "unavailable";
  }
}
