// POST /api/auth/register — dang ky mo tai khoan nguoi dung moi
//
// - Rate limit theo IP + theo email (chong tao tai khoan hang loat).
// - Tao user qua Admin API (service key) voi email_confirm = true: dung duoc
//   ngay, khong phu thuoc toggle "Allow new users to sign up" / "Confirm email"
//   cua project (app tu kiem soat chinh sach dang ky).
// - Tra ve session + set cookie giong /api/auth/login.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, ok, fail, withErrorHandling, assertSameOrigin } from "@/lib/api";
import { getEnv } from "@/lib/env";
import {
  sbAdminGetUserByEmail,
  sbAdminCreateUser,
  sbPasswordGrant,
  SupabaseAuthError,
} from "@/lib/supabase-auth";
import { setAuthCookies } from "@/lib/session";
import { ensureProfile, isAdminAccount } from "@/services/profile-service";
import { hitRateLimit, clientIp, RATE_LIMITS } from "@/lib/rate-limit";
import { turnstileEnabled, verifyTurnstile } from "@/lib/turnstile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withErrorHandling(async (req: NextRequest) => {
  assertSameOrigin(req);
  const { email, password, turnstileToken } = await parseBody(
    req,
    z.object({
      email: z.string().trim().min(1, "Vui lòng nhập email").email("Email không hợp lệ").max(320),
      password: z.string().min(8, "Mật khẩu phải có ít nhất 8 ký tự").max(200),
      turnstileToken: z.string().max(3000).optional(),
    })
  );
  const env = getEnv();
  if (env.authProvider !== "supabase") {
    return fail("Đăng ký chỉ hỗ trợ ở môi trường dùng Supabase Auth.", 400, "unsupported_provider");
  }

  // ---- Rate limit: theo IP va theo email ----
  const ip = clientIp(req);
  const normalizedEmail = email.trim().toLowerCase();
  const [byIp, byEmail] = await Promise.all([
    hitRateLimit(`register:ip:${ip}`, RATE_LIMITS.register.limit, RATE_LIMITS.register.windowMs),
    hitRateLimit(`register:email:${normalizedEmail}`, RATE_LIMITS.register.limit, RATE_LIMITS.register.windowMs),
  ]);
  if (!byIp.allowed || !byEmail.allowed) {
    const retryAfterSec = Math.ceil(Math.max(byIp.retryAfterMs, byEmail.retryAfterMs) / 1000);
    return NextResponse.json(
      { error: "Bạn đã đăng ký quá nhiều lần, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.max(1, retryAfterSec)) } }
    );
  }

  // ---- Chong bot: Turnstile (chi khi da cau hinh secret) ----
  if (turnstileEnabled() && !(await verifyTurnstile(turnstileToken, ip))) {
    return fail("Xác minh chống bot thất bại. Vui lòng thử lại.", 400, "turnstile_failed");
  }

  // ---- Tao tai khoan (Admin API, da xac nhan email) ----
  let session;
  try {
    const existing = await sbAdminGetUserByEmail(normalizedEmail);
    if (existing) {
      return fail("Email này đã có tài khoản. Hãy đăng nhập.", 409, "email_exists");
    }
    await sbAdminCreateUser(normalizedEmail, password);
    session = await sbPasswordGrant(normalizedEmail, password);
  } catch (err) {
    if (err instanceof SupabaseAuthError) {
      const code = err.code ?? "";
      const msg = err.message.toLowerCase();
      // 422/400 khi email vua bi tao boi request khac -> bao trung lap than thien
      if (code === "email_exists" || msg.includes("already") || msg.includes("registered") || err.status === 422) {
        return fail("Email này đã có tài khoản. Hãy đăng nhập.", 409, "email_exists");
      }
      throw err;
    }
    throw err;
  }

  const user = { id: session.user.id, email: session.user.email ?? normalizedEmail };
  await ensureProfile(user);
  const isAdmin = await isAdminAccount(user);

  const res = ok({ user, provider: "supabase", isAdmin }) as NextResponse;
  return setAuthCookies(res, {
    accessToken: session.access_token,
    accessMaxAge: Math.max(60, session.expires_in - 60),
    refreshToken: session.refresh_token,
    refreshMaxAge: 60 * 60 * 24 * 30,
  });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
