// =============================================================
// Rate limiter (server) — DB-backed fixed window (Supabase REST)
//
// Dung Supabase PostgREST (HTTP) thay vi Prisma TCP, de tuong thich
// voi Vercel serverless (chi cho phep outbound HTTP).
//
// ATOMIC (migration 0003): uu tien ham SQL rate_limit_hit() —
// upsert + tang dem trong MOT statement (khong con race
// select->update cua fixed window). Neu ham chua duoc ap (dev shim
// khong co RPC, hoac chu so huu chua chay migration 0003) thi tu
// fallback ve logic client-side duoi day.
//
// FAIL-OPEN (lua chon thiet ke): khi DB khong phan hoi, rate limit
// cho phep qua de khong lam chet ca app — day la protection-in-depth
// chong brute-force, KHONG phai lop xac thuc. Cac endpoint auth
// (login/refresh) van tu choi o buoc xac thuc chinh khi DB that bai.
// =============================================================

import { supabase } from "@/lib/supabase";

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  windowStart: number;
  retryAfterMs: number;
}

function windowStartFor(windowMs: number): number {
  return Math.floor(Date.now() / windowMs) * windowMs;
}

let lastSweep = 0;
async function sweepOldWindows(): Promise<void> {
  const now = Date.now();
  if (now - lastSweep < 10 * 60 * 1000) return;
  lastSweep = now;
  try {
    await supabase
      .from("rate_limit_hits")
      .delete()
      .lt("window_start", new Date(now - 24 * 3600 * 1000).toISOString());
  } catch {
    // best-effort
  }
}

function failOpen(windowStart: number): RateLimitResult {
  return { allowed: true, count: 0, windowStart, retryAfterMs: 0 };
}

export async function hitRateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const windowStart = windowStartFor(windowMs);
  const windowDate = new Date(windowStart).toISOString();

  // ƯU TIÊN hàm SQL atomic (migration 0003): upsert + increment trong
  // MỘT statement server-side — triệt tiêu cửa sổ race select→update
  // của fixed-window (2 request đồng thời cùng cửa sổ trước đây đều
  // thấy "chưa có row" → double insert → đếm sai).
  try {
    const { data, error } = await supabase.rpc("rate_limit_hit", {
      p_key: key,
      p_window_start: windowDate,
    });
    if (!error && typeof data === "number") {
      void sweepOldWindows().catch(() => undefined);
      return {
        allowed: data <= limit,
        count: data,
        windowStart,
        retryAfterMs: windowStart + windowMs - Date.now(),
      };
    }
    // Lỗi RPC (hàm chưa áp — migration 0003 chưa chạy, hoặc môi trường
    // dev pgrst-shim không có RPC) → fallback logic client-side dưới đây.
  } catch {
    // Lỗi mạng/lỗi bất ngờ → fallback client-side (như cũ).
  }

  let count: number;

  try {
    // Select existing
    const { data: existing } = await supabase
      .from("rate_limit_hits")
      .select("count")
      .eq("key", key)
      .eq("window_start", windowDate)
      .maybeSingle();

    if (existing) {
      // Increment
      const newCount = (existing.count ?? 0) + 1;
      await supabase
        .from("rate_limit_hits")
        .update({ count: newCount })
        .eq("key", key)
        .eq("window_start", windowDate);
      count = newCount;
    } else {
      // Insert
      const { error } = await supabase
        .from("rate_limit_hits")
        .insert({ key, window_start: windowDate, count: 1 });
      if (error) {
        // Race: another request inserted first -> read again
        const { data: retry } = await supabase
          .from("rate_limit_hits")
          .select("count")
          .eq("key", key)
          .eq("window_start", windowDate)
          .maybeSingle();
        count = retry ? (retry.count ?? 0) + 1 : limit + 1;
        if (retry) {
          await supabase
            .from("rate_limit_hits")
            .update({ count })
            .eq("key", key)
            .eq("window_start", windowDate);
        }
      } else {
        count = 1;
      }
    }
  } catch (err) {
    console.error("[rate-limit] DB error:", err);
    return failOpen(windowStart);
  }

  void sweepOldWindows().catch(() => undefined);

  return {
    allowed: count <= limit,
    count,
    windowStart,
    retryAfterMs: windowStart + windowMs - Date.now(),
  };
}

export function clientIp(req: { headers: { get(name: string): string | null } }) {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip") ?? "unknown";
}

export const RATE_LIMITS = {
  login: { limit: 10, windowMs: 15 * 60 * 1000 },
  loginEmail: { limit: 10, windowMs: 15 * 60 * 1000 },
  // Dang ky mo: 5 lan/gio theo IP va theo email (chong tao tai khoan hang loat)
  register: { limit: 5, windowMs: 60 * 60 * 1000 },
  refresh: { limit: 60, windowMs: 5 * 60 * 1000 },
  presign: { limit: 1000, windowMs: 10 * 60 * 1000 },
  uploadProxy: { limit: 600, windowMs: 10 * 60 * 1000 },
  abort: { limit: 60, windowMs: 10 * 60 * 1000 },
  cleanup: { limit: 10, windowMs: 60 * 60 * 1000 },
  // 1 lan audit = ~ceil(N/1000) request (10.7k object -> 11 request);
  // 60/gio cho phep ~5 lan quet day du moi gio — van bao ve DB.
  audit: { limit: 60, windowMs: 60 * 60 * 1000 },
  write: { limit: 300, windowMs: 10 * 60 * 1000 },
  // Storage Admin: them/sua/xoa kho, test-connection, dong bo — it nhung quyen cao
  storageAdmin: { limit: 60, windowMs: 60 * 1000 },
  storageTest: { limit: 30, windowMs: 60 * 1000 },
} as const;