// =============================================================
// Boc URL media qua Cloudflare Worker cache (mien phi) neu da cau hinh.
// MEDIA_CACHE_BASE vd: https://media-cache.<subdomain>.workers.dev
// Worker chi chap nhan URL presigned cua R2/B2 (co chu ky) nen khong
// phai proxy mo. Chua cau hinh -> tra URL goc nhu cu.
// =============================================================

const BASE = process.env.MEDIA_CACHE_BASE?.replace(/\/+$/, "");

export function mediaCacheEnabled(): boolean {
  return Boolean(BASE);
}

export function mediaCacheUrl(presignedUrl: string): string {
  if (!BASE || !presignedUrl) return presignedUrl;
  return `${BASE}/?u=${encodeURIComponent(presignedUrl)}`;
}
