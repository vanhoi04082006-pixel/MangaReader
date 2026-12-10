// =============================================================
// Multi-Storage — Validate endpoint khi admin them kho moi
//
// Admin duoc nhap endpoint tuy y -> day la be mat SSRF: server
// se gui request (HeadBucket co ky SigV4) toi endpoint do.
// Phong thu nhieu lop:
//  1. Chi https (http chi cho phep o dev — vd MinIO localhost).
//  2. Khong chua username/password trong URL.
//  3. Chan hostname/IP thuoc vung private/loopback/link-local/
//     cloud-metadata (169.254.169.254) ke ca dang so.
//  4. Chan port la (chi 443 mac dinh; dev 80/9000 cho MinIO localhost).
//  5. (Async) Resolve DNS — neu bat ky ban ghi nao thuoc vung
//     private thi chan (chong rebinding co ban; TOCTOU van con
//     o muc do nho — ghi ro trong tai lieu).
// =============================================================

export interface EndpointValidation {
  ok: boolean;
  error?: string;
  /** URL da chuan hoa (bo trailing slash, bo fragment). */
  url?: string;
  hostname?: string;
  isHttps: boolean;
}

function isPrivateIpv4(ip: string): boolean {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 127) return true; // loopback
  if (a === 10) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (v === "::1" || v === "::") return true;
  if (/^f[cd][0-9a-f]{2}:/.test(v)) return true; // unique local fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(v)) return true; // link-local fe80::/10
  if (v.startsWith("::ffff:")) {
    const mapped = v.slice("::ffff:".length);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(mapped)) return isPrivateIpv4(mapped);
  }
  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(h)) return true;
  if (h.endsWith(".local")) return true;
  if (h.endsWith(".internal")) return true;
  return false;
}

/** Kiem tra dong bo tren chuoi hostname/IP (khong can DNS). */
export function validateStorageEndpoint(
  raw: string,
  opts: { allowHttp?: boolean } = {}
): EndpointValidation {
  const fail = (error: string, isHttps = false): EndpointValidation => ({
    ok: false,
    error,
    isHttps,
  });

  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return fail("Endpoint không phải URL hợp lệ.");
  }

  const isHttps = url.protocol === "https:";
  if (!isHttps && url.protocol !== "http:") {
    return fail("Endpoint chỉ chấp nhận giao thức https.", false);
  }
  if (!isHttps && !opts.allowHttp) {
    return fail("Endpoint phải dùng https (http chỉ được phép ở môi trường dev).", false);
  }
  if (url.username || url.password) {
    return fail("Endpoint không được chứa username/password trong URL.", isHttps);
  }
  if (url.hash) {
    // Bo fragment cho nhe nhàng thay vi chan cung (endpoint khong co fragment)
    url.hash = "";
  }
  const hostname = url.hostname.toLowerCase();
  if (!hostname) return fail("Endpoint thiếu hostname.", isHttps);
  if (isLocalHostname(hostname)) {
    return fail("Endpoint trỏ tới máy nội bộ/localhost — bị chặn để chống SSRF.", isHttps);
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) && isPrivateIpv4(hostname)) {
    return fail("Endpoint dùng IP private/loopback/link-local — bị chặn để chống SSRF.", isHttps);
  }
  if (hostname.includes(":") && isPrivateIpv6(hostname)) {
    return fail("Endpoint dùng IPv6 private/loopback — bị chặn để chống SSRF.", isHttps);
  }
  // Port: https chi 443 (hoac mac dinh); http dev cho 80 hoac MinIO 9000 tren localhost da chan o tren
  if (url.port) {
    const port = Number(url.port);
    const allowed = isHttps ? port === 443 : port === 80 || port === 9000;
    if (!allowed) {
      return fail(`Port ${port} không được phép cho storage endpoint.`, isHttps);
    }
  }

  return { ok: true, url: url.toString().replace(/\/$/, ""), hostname, isHttps };
}

/**
 * Lop async: resolve DNS va chan neu bat ky dia chi nao thuoc vung
 * private. Bo qua neu hostname da la IP public (da kiem o lop sync).
 * Loi DNS -> coi nhu khong hop le (test-connection se bao loi mang).
 */
export async function assertEndpointDnsPublic(hostname: string): Promise<void> {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(":")) return;
  const { lookup } = await import("node:dns/promises");
  let records: Array<{ address: string }> = [];
  try {
    records = await lookup(hostname, { all: true });
  } catch {
    throw new Error(`Không resolve được hostname: ${hostname}`);
  }
  for (const r of records) {
    const priv = r.address.includes(":")
      ? isPrivateIpv6(r.address)
      : isPrivateIpv4(r.address);
    if (priv) {
      throw new Error(
        `Hostname ${hostname} resolve tới IP nội bộ/private — bị chặn để chống SSRF.`
      );
    }
  }
}

export { isPrivateIpv4, isPrivateIpv6, isLocalHostname };
