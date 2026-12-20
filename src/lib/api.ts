// =============================================================
// API helpers: response chuan, error handling, auth guard,
// zod validation cho body/query, CSRF origin check
//
// requireUser()  : xac thuc session hop le (401 neu khong)
// requireAdmin() : xac thuc + phai la admin duy nhat (401/403)
// assertSameOrigin(): chong CSRF cho mutation co cookie session
// =============================================================

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser, getSessionUserStrict, type SessionUser } from "@/lib/session";
import { SupabaseAuthError } from "@/lib/supabase-auth";
import { getEnv } from "@/lib/env";

/**
 * Kiem tra vai tro admin cua tai khoan. Import dong de khong keo Supabase
 * client vao luc nap module (unit test cua api.ts khong can env/DB).
 */
async function hasAdminRole(user: SessionUser): Promise<boolean> {
  const { isAdminAccount } = await import("@/services/profile-service");
  return isAdminAccount(user);
}

/** Chan tai khoan bi admin khoa (kiem tra ngay, khong phu thuoc cache token). */
async function assertNotBlocked(user: SessionUser): Promise<void> {
  const { isAccountBlocked } = await import("@/services/profile-service");
  if (await isAccountBlocked(user.id)) {
    throw new ApiError("Tài khoản đã bị khóa. Liên hệ quản trị viên.", 403, "account_blocked");
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function ok<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data as object, {
    ...init,
    headers: { "Cache-Control": "no-store", ...(init?.headers ?? {}) },
  });
}

export function fail(message: string, status = 400, code?: string): NextResponse {
  return NextResponse.json({ error: message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Auth guard — throw 401/503 ApiError neu session khong hop le */
export async function requireUser(req: NextRequest): Promise<SessionUser> {
  const user = await getSessionUser(req);
  if (!user) throw new ApiError("Chưa đăng nhập hoặc phiên đã hết hạn.", 401, "unauthorized");
  await assertNotBlocked(user);
  return user;
}

/** Guard cho mutation cua nguoi dung thuong: CSRF + session hop le. */
export async function requireUserMutation(req: NextRequest): Promise<SessionUser> {
  assertSameOrigin(req);
  return requireUser(req);
}

/**
 * Admin guard — ranh gioi phan quyen trung tam (server-side).
 * - 401: chua dang nhap / token het han
 * - 403: da xac thuc nhung KHONG phai admin (vd tai khoan Supabase khac)
 *
 * Moi API bao ve du lieu phai dung guard nay chu KHONG chi tin route
 * protection phia frontend. Email/UUID duoc lay tu session da xac thuc
 * voi Supabase (khong tin gia tri client gui len).
 */
export async function requireAdmin(req: NextRequest): Promise<SessionUser> {
  const user = await getSessionUser(req);
  if (!user) throw new ApiError("Chưa đăng nhập hoặc phiên đã hết hạn.", 401, "unauthorized");
  await assertNotBlocked(user);
  if (!(await hasAdminRole(user))) {
    throw new ApiError("Tài khoản không có quyền thực hiện thao tác này.", 403, "forbidden");
  }
  return user;
}

// ---------------- CSRF / Origin validation ---------------------

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Chong CSRF cho cac request mutation co cookie dang nhap:
 * - Origin (hoac Referer) phai cung host voi request (hoac host do proxy forward).
 * - Sec-Fetch-Site (neu trinh duyet gui) phai la same-origin/same-site/none.
 *
 * Request xac thuc bang Bearer token khong co cookie -> khong anh huong
 * (CSRF chi tinh huong cookie tu dong gui kem cross-site).
 * Upload presigned PUT truc tiep len R2 khong di qua day (khong bi anh huong).
 */
export function assertSameOrigin(req: NextRequest): void {
  if (!MUTATION_METHODS.has(req.method.toUpperCase())) return;
  // Chi kiem tra khi request dung cookie session (CSRF vector)
  if (req.cookies.size === 0) return;

  // Fetch Metadata: neu co Sec-Fetch-Site va khong phai same-origin/same-site/none -> chan
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && !["same-origin", "same-site", "none"].includes(fetchSite)) {
    throw new ApiError("Yêu cầu cross-site bị từ chối.", 403, "csrf");
  }

  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const host =
    req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host");

  // Xac dinh scheme cua request (fail-closed: neu khong co proto header
  // o production (TLS-terminating proxy) thi dung protocol cua request URL).
  const requestProto = forwardedProto || new URL(req.url).protocol.replace(":", "");
  const canonicalOrigin = host ? `${requestProto}://${host}` : null;

  const originHeader = req.headers.get("origin");
  const referer = req.headers.get("referer");

  const originOrigin = (() => {
    if (originHeader && originHeader !== "null") {
      try {
        return new URL(originHeader).origin;
      } catch {
        return "__invalid__";
      }
    }
    if (referer) {
      try {
        return new URL(referer).origin;
      } catch {
        return "__invalid__";
      }
    }
    return null; // khong co ca Origin lan Referer
  })();

  if (originOrigin === null) {
    // Trinh duyet hien dai luon gui Origin (fetch/XHR/form POST).
    // Mat ca hai header voi cookie -> bat thuong -> chan (fail closed).
    throw new ApiError("Thiếu thông tin nguồn yêu cầu (Origin/Referer).", 403, "csrf");
  }
  if (canonicalOrigin) {
    // So sanh FULL origin (scheme + host) — chong cross-scheme same-host.
    if (originOrigin !== canonicalOrigin) {
      throw new ApiError("Yêu cầu cross-site bị từ chối.", 403, "csrf");
    }
    return;
  }
  // Khong co Host header (hiem) — so voi NEXT_PUBLIC_APP_URL lam anchor thu hai
  try {
    const appOrigin = new URL(getEnv().appUrl).origin;
    if (originOrigin !== appOrigin) {
      throw new ApiError("Yêu cầu cross-site bị từ chối.", 403, "csrf");
    }
  } catch {
    throw new ApiError("Yêu cầu cross-site bị từ chối.", 403, "csrf");
  }
}

/** Guard day du cho mutation admin: CSRF + admin. */
export async function requireAdminMutation(req: NextRequest): Promise<SessionUser> {
  assertSameOrigin(req);
  return requireAdmin(req);
}

/**
 * Guard cho thao tac PHA HOAI (xoa truyen/chapter/trang, cleanup storage):
 * CSRF + admin + xac minh session UY QUYEN (khong qua cache 90s).
 *
 * Xac minh gom 2 lop (xem getSessionUserStrict + src/lib/session-verify.ts):
 * 1. GET /auth/v1/user truc tiep voi access token (danh tinh + het han;
 *    tren du an nay GoTrue con tu choi token cua session da revoke —
 *    403 session_not_found, chung minh bang thu nghiem thuc).
 * 2. Doc bang auth.sessions qua Prisma (postgres role, tham so hoa) —
 *    session phai con ton tai + thuoc dung user. Ket qua khong xac dinh
 *    duoc -> TU CHOI (fail closed). Doc truc tiep DB (khong qua cache
 *    instance) -> chong duoc replay token da logout tren BAT KY runtime
 *    instance nao (Vercel multi-instance).
 */
export async function requireAdminDestructive(req: NextRequest): Promise<SessionUser> {
  assertSameOrigin(req);
  const user = await getSessionUserStrict(req);
  if (!user) throw new ApiError("Chưa đăng nhập hoặc phiên đã hết hạn.", 401, "unauthorized");
  await assertNotBlocked(user);
  if (!(await hasAdminRole(user))) {
    throw new ApiError("Tài khoản không có quyền thực hiện thao tác này.", 403, "forbidden");
  }
  return user;
}

/** Parse JSON body theo zod schema — throw ApiError 400 co thong bao ro rang */
export async function parseBody<T>(req: NextRequest, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError("Dữ liệu gửi lên không phải JSON hợp lệ.", 400, "invalid_json");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path?.join(".");
    throw new ApiError(
      `${path ? `[${path}] ` : ""}${first?.message ?? "Dữ liệu không hợp lệ"}`,
      400,
      "validation_error"
    );
  }
  return result.data;
}

export function parseQuery<T>(req: NextRequest, schema: z.ZodType<T>): T {
  const params = Object.fromEntries(new URL(req.url).searchParams.entries());
  const result = schema.safeParse(params);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new ApiError(
      `${first?.path?.join(".") ? `[${first.path.join(".")}] ` : ""}${first?.message ?? "Tham số không hợp lệ"}`,
      400,
      "validation_error"
    );
  }
  return result.data;
}

/** Wrapper cho route handler: chuyen exception thanh phan hoi API chuan */
export function handleError(err: unknown): NextResponse {
  if (err instanceof ApiError) return fail(err.message, err.status, err.code);
  if (err instanceof SupabaseAuthError) return fail(err.message, err.status, err.code);
  if (err instanceof z.ZodError) {
    return fail(err.issues[0]?.message ?? "Dữ liệu không hợp lệ", 400, "validation_error");
  }
  // Prisma known errors
  const e = err as { code?: string; message?: string; meta?: { target?: string[] } };
  if (e?.code === "P2002") {
    return fail(`Giá trị bị trùng: ${e.meta?.target?.join(", ") ?? "ràng buộc unique"}`, 409, "conflict");
  }
  if (e?.code === "P2025") {
    return fail("Không tìm thấy bản ghi.", 404, "not_found");
  }
  if (e?.code === "P2003") {
    return fail("Dữ liệu liên quan không tồn tại (khóa ngoại).", 400, "fk_violation");
  }
  console.error("[api] Unhandled error:", err);
  return fail("Lỗi hệ thống, vui lòng thử lại.", 500, "internal");
}

/** Tien ich tao route handler co error handling tich hop */
export function withErrorHandling<Ctx>(
  handler: (req: NextRequest, ctx: Ctx) => Promise<NextResponse>
) {
  return async (req: NextRequest, ctx: Ctx): Promise<NextResponse> => {
    try {
      return await handler(req, ctx);
    } catch (err) {
      return handleError(err);
    }
  };
}
