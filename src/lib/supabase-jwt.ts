// =============================================================
// Xac minh JWT cua Supabase CUC BO (khong goi mang moi request).
//
// Supabase moi ky access token bang khoa bat doi xung (ES256/RS256)
// va cong khai public key tai /auth/v1/.well-known/jwks.json.
// Ta cache JWKS 1 gio + xac minh chu ky bang node:crypto.
// Ho tro them HS256 (du an cu dung JWT secret) neu co SUPABASE_JWT_SECRET.
//
// LUU Y BAO MAT: xac minh cuc bo khong biet session da bi thu hoi hay chua
// -> token da logout van dung duoc toi khi het han (mac dinh 1 gio).
// Cac thao tac PHA HOAI van dung getSessionUserStrict (kiem tra auth.sessions).
// =============================================================

import crypto from "node:crypto";
import { getEnv } from "@/lib/env";

export interface SupabaseJwtPayload {
  sub?: string;
  email?: string;
  exp?: number;
  session_id?: string;
  role?: string;
}

const JWKS_TTL_MS = 60 * 60 * 1000;
const globalForJwks = globalThis as unknown as {
  __mrJwks?: { at: number; keys: Map<string, crypto.KeyObject> };
};

async function getJwks(force = false): Promise<Map<string, crypto.KeyObject>> {
  const cache = globalForJwks.__mrJwks;
  if (!force && cache && Date.now() - cache.at < JWKS_TTL_MS) return cache.keys;
  const env = getEnv();
  if (!env.supabase.url) return cache?.keys ?? new Map();
  try {
    const res = await fetch(`${env.supabase.url}/auth/v1/.well-known/jwks.json`, { cache: "no-store" });
    if (!res.ok) return cache?.keys ?? new Map();
    const data = (await res.json()) as { keys?: Array<Record<string, unknown>> };
    const keys = new Map<string, crypto.KeyObject>();
    for (const jwk of data.keys ?? []) {
      try {
        const kid = String(jwk.kid ?? "");
        if (!kid) continue;
        keys.set(kid, crypto.createPublicKey({ key: jwk as JsonWebKey, format: "jwk" }));
      } catch {
        // bo qua key khong ho tro
      }
    }
    globalForJwks.__mrJwks = { at: Date.now(), keys };
    return keys;
  } catch {
    return cache?.keys ?? new Map();
  }
}

/**
 * Xac minh access token Supabase bang chu ky cuc bo.
 * Tra ve payload khi chu ky hop le + chua het han, null neu khong.
 */
export async function verifySupabaseJwt(token: string): Promise<SupabaseJwtPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: { alg?: string; kid?: string };
  let payload: SupabaseJwtPayload;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!payload?.exp || payload.exp <= Math.floor(Date.now() / 1000)) return null;
  if (!payload.sub) return null;

  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], "base64url");

  if (header.alg === "ES256" || header.alg === "RS256") {
    let keys = await getJwks();
    let key = header.kid ? keys.get(header.kid) : undefined;
    if (!key && header.kid) {
      keys = await getJwks(true); // kid moi (khoa vua xoay) -> tai lai 1 lan
      key = keys.get(header.kid);
    }
    if (!key) return null;
    try {
      const ok = crypto.verify(
        "sha256",
        signingInput,
        { key, ...(header.alg === "ES256" ? { dsaEncoding: "ieee-p1363" as const } : {}) },
        signature
      );
      return ok ? payload : null;
    } catch {
      return null;
    }
  }

  if (header.alg === "HS256") {
    const secret = process.env.SUPABASE_JWT_SECRET;
    if (!secret) return null;
    // Du an cu: secret dung nguyen chuoi; thu them dang giai ma base64 cho tuong thich.
    for (const key of [secret, Buffer.from(secret, "base64")]) {
      const expected = crypto.createHmac("sha256", key).update(signingInput).digest();
      if (expected.length === signature.length && crypto.timingSafeEqual(expected, signature)) return payload;
    }
    return null;
  }
  return null;
}
