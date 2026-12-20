// POST /api/auth/login — dang nhap (Supabase Auth hoac local dev)
//
// Bao mat:
// - Rate limit theo IP + theo email (chong brute force)
// - Dang nhap mo cho moi tai khoan da dang ky; quyen admin kiem tra theo
//   vai tro (env pin ADMIN_EMAIL/ADMIN_USER_ID hoac profiles.role)
// - ADMIN_USER_ID bat buoc trong production: UUID phai khop voi user Supabase
//   (fail closed — khong co fallback email-only trong production)
// - Provider local bi tu choi trong production (fail closed)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, ok, fail, withErrorHandling, assertSameOrigin } from "@/lib/api";
import { getEnv, adminIdentityConfigIssue } from "@/lib/env";
import { isAccountBlocked, isAdminAccount } from "@/services/profile-service";
import {
  sbPasswordGrant,
  sbAdminGetUserByEmail,
  sbAdminCreateUser,
  sbRevokeSession,
} from "@/lib/supabase-auth";
import {
  setAuthCookies,
  verifyLocalCredentials,
  localJwtSign,
} from "@/lib/session";
import { SupabaseAuthError } from "@/lib/supabase-auth";
import { ensureProfile } from "@/services/profile-service";
import { hitRateLimit, clientIp, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withErrorHandling(async (req: NextRequest) => {
  assertSameOrigin(req);
  const { email, password } = await parseBody(
    req,
    z.object({
      email: z.string().trim().min(1, "Vui lòng nhập email").email("Email không hợp lệ"),
      password: z.string().min(1, "Vui lòng nhập mật khẩu").max(200),
    })
  );
  const env = getEnv();

  // ---- Rate limit: theo IP va theo email (chong brute force) ----
  const ip = clientIp(req);
  const [byIp, byEmail] = await Promise.all([
    hitRateLimit(`login:ip:${ip}`, RATE_LIMITS.login.limit, RATE_LIMITS.login.windowMs),
    hitRateLimit(`login:email:${email.trim().toLowerCase()}`, RATE_LIMITS.loginEmail.limit, RATE_LIMITS.loginEmail.windowMs),
  ]);
  if (!byIp.allowed || !byEmail.allowed) {
    const retryAfterSec = Math.ceil(Math.max(byIp.retryAfterMs, byEmail.retryAfterMs) / 1000);
    return NextResponse.json(
      { error: "Thao tác quá nhanh, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.max(1, retryAfterSec)) } }
    );
  }

  // ---- Provider validation (production phai Supabase, fail closed) ----
  if (env.authProvider === null) {
    // AUTH_PROVIDER=local trong production hoac gia tri khong hop le
    return fail(
      "Cấu hình xác thực không hợp lệ cho production (AUTH_PROVIDER=local bị cấm).",
      500,
      "config_invalid"
    );
  }

  // ---- Admin identity pinning: BAT BUOC trong production ----
  // ADMIN_USER_ID phai ton tai + la UUID hop le truoc khi den gan Supabase.
  // Thieu/mai -> tu choi som (fail closed), KHONG fallback email-only.
  if (env.authProvider === "supabase") {
    const issue = adminIdentityConfigIssue();
    if (issue && env.isProd) {
      return fail(
        "Cấu hình thiếu ADMIN_USER_ID (bắt buộc trong production). Chạy scripts/bootstrap-admin.ts để lấy UUID.",
        500,
        "config_invalid"
      );
    }
  }

  if (env.authProvider === "local") {
    const user = verifyLocalCredentials(email, password);
    if (!user) {
      return fail("Email hoặc mật khẩu không đúng.", 401, "invalid_credentials");
    }
    if (!env.authSecret) {
      return fail("AUTH_SECRET chưa được cấu hình.", 500, "config");
    }
    await ensureProfile(user);
    const token = localJwtSign({ sub: user.id, email: user.email }, env.authSecret, 7 * 24 * 3600);
    const res = ok({ user, provider: "local", isAdmin: true });
    return setAuthCookies(res, { localToken: token, localMaxAge: 7 * 24 * 3600 });
  }

  // ---- Supabase mode ----
  // Dang nhap mo cho moi tai khoan da dang ky (admin lan user).

  // Bootstrap (lan dau): tao admin user neu chua ton tai (email_confirm = true).
  // Chi tao cho CHINH XAC email admin da cau hinh + can ADMIN_PASSWORD.
  const isAdminEmail = Boolean(env.admin.email) && email.trim().toLowerCase() === env.admin.email;
  try {
    const existing = isAdminEmail ? await sbAdminGetUserByEmail(email) : null;
    if (isAdminEmail && !existing && env.admin.password) {
      const created = await sbAdminCreateUser(email, env.admin.password);
      // Neu ADMIN_USER_ID da cau hinh ma user moi tao khac UUID -> ngay lap tuc bao loi
      // (chong chiem admin email boi nguoi khac truoc khi owner bootstrap)
      if (env.admin.userId && created.id.toLowerCase() !== env.admin.userId) {
        return fail(
          "UUID tài khoản admin vừa tạo không khớp ADMIN_USER_ID. Kiểm tra cấu hình.",
          500,
          "admin_identity_mismatch"
        );
      }
    }
  } catch (err) {
    console.error("[auth/login] bootstrap admin check failed:", err);
    // khong chan login neu admin API tam loi — van thu password grant
  }

  let session;
  try {
    session = await sbPasswordGrant(email, password);
  } catch (err) {
    // Supabase tra 400 cho sai credentials — chuan hoa thanh 401 (auth semantics)
    if (err instanceof SupabaseAuthError && err.status === 400) {
      return fail("Email hoặc mật khẩu không đúng.", 401, "invalid_credentials");
    }
    throw err;
  }
  const user = { id: session.user.id, email: session.user.email ?? email };

  await ensureProfile(user);
  // Tai khoan bi admin khoa -> thu hoi session vua cap
  if (await isAccountBlocked(user.id)) {
    await sbRevokeSession(session.access_token).catch(() => undefined);
    return fail("Tài khoản đã bị khóa. Liên hệ quản trị viên.", 403, "account_blocked");
  }
  const isAdmin = await isAdminAccount(user);

  const res = ok({ user, provider: "supabase", isAdmin }) as NextResponse;
  return setAuthCookies(res, {
    accessToken: session.access_token,
    accessMaxAge: Math.max(60, session.expires_in - 60),
    refreshToken: session.refresh_token,
    refreshMaxAge: 60 * 60 * 24 * 30,
  });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
