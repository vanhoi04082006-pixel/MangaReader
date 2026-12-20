// =============================================================
// Cloudflare Turnstile (CAPTCHA mien phi) — xac minh phia server.
// Chi bat khi da cau hinh TURNSTILE_SECRET_KEY; chua cau hinh thi
// bo qua (khong chan dang ky) de moi truong dev chay binh thuong.
// =============================================================

export function turnstileEnabled(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

/** Xac minh token tu widget Turnstile. Tra ve true neu hop le. */
export async function verifyTurnstile(token: string | undefined, remoteIp?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // chua cau hinh -> khong chan
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as { success?: boolean };
    return data.success === true;
  } catch (err) {
    console.error("[turnstile] verify error:", err);
    return false; // fail closed khi da cau hinh
  }
}
