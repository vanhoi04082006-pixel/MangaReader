// =============================================================
// Cloudflare Worker: cache ảnh media trước R2 (miễn phí).
//
// Nhận ?u=<presigned R2 URL>. Chỉ cho phép host R2 và URL có chữ ký
// (X-Amz-Signature) — worker không thể tải object tùy tiện, chỉ những
// object mà app đã ký. Cache theo pathname (bỏ query chữ ký) nên các
// lần xem sau / người xem khác cùng object đều hưởng cache biên.
//
// Request có Range (video) được chuyển tiếp nguyên vẹn, không cache.
// =============================================================

// R2 (egress mien phi) + B2 (giam han muc tai xuong bang cache bien)
const ALLOWED_HOST_SUFFIXES = [".r2.cloudflarestorage.com", ".backblazeb2.com"];
const CACHE_TTL_SECONDS = 86400;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = url.searchParams.get("u");
    if (!target) return new Response("missing u", { status: 400 });

    let t;
    try {
      t = new URL(target);
    } catch {
      return new Response("bad u", { status: 400 });
    }
    if (!ALLOWED_HOST_SUFFIXES.some((s) => t.hostname.endsWith(s))) return new Response("host not allowed", { status: 403 });
    if (!t.searchParams.has("X-Amz-Signature")) return new Response("unsigned", { status: 403 });

    // Video / request theo đoạn: chuyển tiếp, không cache.
    const range = request.headers.get("range");
    if (range) {
      return fetch(t.toString(), { headers: { Range: range } });
    }

    const cacheKey = new Request(`https://media-cache.internal${t.hostname}${t.pathname}`, { method: "GET" });
    const cache = caches.default;

    let cached = await cache.match(cacheKey);
    if (cached) {
      const hit = new Response(cached.body, cached);
      hit.headers.set("X-Media-Cache", "HIT");
      return hit;
    }

    const origin = await fetch(t.toString());
    if (!origin.ok) return origin;

    const res = new Response(origin.body, origin);
    res.headers.set("Cache-Control", `public, max-age=${CACHE_TTL_SECONDS}`);
    res.headers.set("X-Media-Cache", "MISS");
    try {
      await cache.put(cacheKey, res.clone());
    } catch {
      // Cache API có thể từ chối object quá lớn — vẫn trả nội dung.
    }
    return res;
  },
};
