// =============================================================
// Unit tests — Multi-Storage (router/quota, ledger, crypto, SSRF,
// adapter ky URL + retry). Khong can server/DB/network that.
// Chay: bun test tests/storage-unit.test.ts
// Env duoc snapshot/hoan nguyen (chung process voi cac file khac).
// =============================================================

import { describe, test, expect, beforeEach, afterAll } from "bun:test";

const ENV_SNAPSHOT: Record<string, string | undefined> = { ...process.env };
afterAll(() => {
  for (const k of Object.keys(process.env)) {
    if (!(k in ENV_SNAPSHOT)) delete process.env[k];
  }
  for (const [k, v] of Object.entries(ENV_SNAPSHOT)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

import {
  InMemoryReservationLedger,
  availableBytes,
  canFit,
  computeProviderStatus,
  effectiveUsedBytes,
  selectProvider,
  usagePercent,
  type ProviderCapacity,
} from "../src/lib/storage/router";
import {
  decryptSecret,
  encryptSecret,
  maskSecret,
  parseEncryptionKey,
} from "../src/lib/storage/crypto";
import { validateStorageEndpoint } from "../src/lib/storage/endpoint";
import {
  createAdapter,
  isRetryableStorageError,
  normalizeStorageError,
  withRetry,
} from "../src/lib/storage/s3-adapter";
import {
  StorageProviderError,
  gbDecimalToBytes,
} from "../src/lib/storage/types";

describe("free-tier cap theo GB thap phan (khong ton chi phi)", () => {
  test("10GB thap phan = 10.000.000.000 bytes (it hon 10 GiB)", () => {
    expect(gbDecimalToBytes(10)).toBe(10_000_000_000);
    expect(gbDecimalToBytes(9.9)).toBe(9_900_000_000);
    expect(gbDecimalToBytes(10)).toBeLessThan(10 * 1024 * 1024 * 1024);
  });

  test("nguong 99% cua free tier van chua duoc anh lon + reserved nho", () => {
    const p = cap({ id: "x", quotaBytes: 10_000_000_000, thresholdBytes: 9_900_000_000, freeQuotaBytes: 10_000_000_000 });
    expect(canFit(p, 50_000_000)).toBe(true); // anh 50MB khi con trong -> vao duoc
    const nearlyFull = { ...p, usedBytes: 9_900_000_000 - 10_000_000 };
    expect(canFit(nearlyFull, 5_000_000)).toBe(true); // vua 5MB trong 10MB con lai
    expect(canFit(nearlyFull, 50_000_000)).toBe(false); // anh 50MB khong vua -> spill kho tiep theo
  });
});

const GiB = 1024 * 1024 * 1024;
const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);

function cap(
  partial: Partial<ProviderCapacity> & { id: string; synchronizing?: boolean }
): ProviderCapacity & { synchronizing?: boolean } {
  return {
    code: partial.id,
    priority: 100,
    enabled: true,
    readOnly: false,
    healthStatus: "healthy",
    usedBytes: 0,
    reservedBytes: 0,
    thresholdBytes: 10 * GiB,
    quotaBytes: 10 * GiB,
    freeQuotaBytes: 10 * GiB,
    ...partial,
  };
}

// ---------------- Router: priority-fill + quota ------------------

describe("selectProvider (priority-fill)", () => {
  const r2 = cap({ id: "r2", priority: 1 });
  const b2 = cap({ id: "b2", priority: 2 });

  test("chọn kho ưu tiên 1 khi còn chỗ", () => {
    expect(selectProvider([b2, r2], 100, "priority-fill")?.id).toBe("r2");
  });

  test("đầy ngưỡng (used+reserved+size) -> tự chuyển kho 2", () => {
    const full = cap({ id: "r2", priority: 1, usedBytes: 10 * GiB - 50, reservedBytes: 0 });
    expect(selectProvider([full, b2], 100, "priority-fill")?.id).toBe("b2");
    // dung bang nguong thi vua (<=)
    expect(selectProvider([full, b2], 50, "priority-fill")?.id).toBe("r2");
  });

  test("reserved cũng tính vào chỗ đã chiếm", () => {
    const p = cap({ id: "r2", priority: 1, usedBytes: 9 * GiB, reservedBytes: 1.5 * GiB });
    expect(canFit(p, 100)).toBe(false);
    expect(availableBytes(p)).toBe(0);
    expect(effectiveUsedBytes(p)).toBe(10.5 * GiB);
  });

  test("tất cả đầy/tắt/chỉ-đọc/lỗi -> null (từ chối upload an toàn)", () => {
    const providers = [
      cap({ id: "a", priority: 1, usedBytes: 10 * GiB }),
      cap({ id: "b", priority: 2, enabled: false }),
      cap({ id: "c", priority: 3, readOnly: true }),
      cap({ id: "d", priority: 4, healthStatus: "error" }),
    ];
    expect(selectProvider(providers, 100, "priority-fill")).toBeNull();
  });

  test("file quá lớn cho mọi kho -> null", () => {
    expect(selectProvider([r2, b2], 11 * GiB, "priority-fill")).toBeNull();
  });
});

describe("selectProvider (strategies khác + manual)", () => {
  test("least-used chọn % dùng thấp nhất", () => {
    const a = cap({ id: "a", priority: 1, usedBytes: 8 * GiB });
    const b = cap({ id: "b", priority: 2, usedBytes: 1 * GiB });
    expect(selectProvider([a, b], 100, "least-used")?.id).toBe("b");
  });

  test("max-available chọn kho còn trống tuyệt đối nhiều nhất", () => {
    const a = cap({ id: "a", priority: 1, usedBytes: 5 * GiB, thresholdBytes: 10 * GiB });
    const b = cap({ id: "b", priority: 2, usedBytes: 5 * GiB, thresholdBytes: 20 * GiB, quotaBytes: 20 * GiB });
    expect(selectProvider([a, b], 100, "max-available")?.id).toBe("b");
  });

  test("round-robin xoay vòng qua các kho còn chỗ", () => {
    const a = cap({ id: "a", priority: 1 });
    const b = cap({ id: "b", priority: 2 });
    const c = cap({ id: "c", priority: 3 });
    const picks = [0, 1, 2, 3, 4].map(
      (n) => selectProvider([a, b, c], 100, "round-robin", { roundRobinCounter: n })?.id
    );
    expect(picks).toEqual(["a", "b", "c", "a", "b"]);
  });

  test("manual: chỉ định theo id/code, đầy thì null (không spill)", () => {
    const a = cap({ id: "a", priority: 1 });
    const b = cap({ id: "b", priority: 2, usedBytes: 10 * GiB });
    expect(selectProvider([a, b], 100, "manual", { providerId: "a" })?.id).toBe("a");
    expect(selectProvider([a, b], 100, "manual", { providerCode: "b" })).toBeNull();
    expect(selectProvider([a, b], 100, "priority-fill", { providerId: "missing" })).toBeNull();
  });
});

describe("computeProviderStatus (ngưỡng 70/85/95%)", () => {
  test("healthy < 70%, warning >= 70%, nearly_full >= 85%, full khi chạm ngưỡng", () => {
    expect(computeProviderStatus(cap({ id: "x", usedBytes: 6 * GiB }))).toBe("healthy");
    expect(computeProviderStatus(cap({ id: "x", usedBytes: 7 * GiB }))).toBe("warning");
    expect(computeProviderStatus(cap({ id: "x", usedBytes: 8.5 * GiB }))).toBe("nearly_full");
    expect(
      computeProviderStatus(cap({ id: "x", usedBytes: 9 * GiB, reservedBytes: 0.5 * GiB }))
    ).toBe("nearly_full");
    expect(
      computeProviderStatus(cap({ id: "x", usedBytes: 9 * GiB, reservedBytes: 1 * GiB }))
    ).toBe("full");
    expect(usagePercent(cap({ id: "x", usedBytes: 5 * GiB }))).toBe(50);
  });

  test("disabled/read_only/error thắng dung lượng", () => {
    expect(computeProviderStatus(cap({ id: "x", enabled: false, usedBytes: 10 * GiB }))).toBe("disabled");
    expect(computeProviderStatus(cap({ id: "x", readOnly: true }))).toBe("read_only");
    expect(computeProviderStatus(cap({ id: "x", healthStatus: "error" }))).toBe("error");
    expect(computeProviderStatus(cap({ id: "x", synchronizing: true }))).toBe("synchronizing");
  });
});

// ---------------- Reservation ledger -----------------------------

describe("InMemoryReservationLedger (concurrent reserve)", () => {
  test("reserve đồng thời không bao giờ vượt ngưỡng, release giải phóng", () => {
    const providers = [cap({ id: "x", usedBytes: 0, thresholdBytes: 1000 })];
    const ledger = new InMemoryReservationLedger(() => providers);
    let success = 0;
    // Mô phỏng 50 request song song cùng xin 100B trên ngưỡng 1000B
    const results = Array.from({ length: 50 }, () => ledger.tryReserve("x", 100));
    for (const r of results) if (r) success += 1;
    expect(success).toBe(10);
    expect(ledger.extraReservedBytes("x")).toBe(1000);
    ledger.release("x", 300);
    expect(ledger.extraReservedBytes("x")).toBe(700);
    expect(ledger.tryReserve("x", 300)).toBe(true);
    ledger.confirm("x", 1000);
    expect(ledger.extraReservedBytes("x")).toBe(0);
  });

  test("reserve hết hạn theo TTL (pod restart/process khác không kẹt chỗ)", async () => {
    const providers = [cap({ id: "x", thresholdBytes: 100 })];
    const ledger = new InMemoryReservationLedger(() => providers, 20);
    expect(ledger.tryReserve("x", 100)).toBe(true);
    expect(ledger.tryReserve("x", 1)).toBe(false);
    await new Promise((r) => setTimeout(r, 30));
    expect(ledger.extraReservedBytes("x")).toBe(0);
    expect(ledger.tryReserve("x", 100)).toBe(true);
  });
});

// ---------------- Crypto ----------------------------------------

describe("credentials encryption (AES-256-GCM)", () => {
  test("roundtrip + mỗi lần mã hóa ra ciphertext khác (IV ngẫu nhiên)", () => {
    const a = encryptSecret("secret-value", KEY_A);
    const b = encryptSecret("secret-value", KEY_A);
    expect(a).not.toBe(b);
    expect(decryptSecret(a, KEY_A)).toBe("secret-value");
    expect(a.startsWith("v1:")).toBe(true);
    expect(a).not.toContain("secret-value");
  });

  test("sai khóa / bị sửa ciphertext -> throw", () => {
    const enc = encryptSecret("s3cr3t", KEY_A);
    expect(() => decryptSecret(enc, KEY_B)).toThrow();
    const parts = enc.split(":");
    parts[3] = Buffer.from("tampered-data").toString("base64");
    expect(() => decryptSecret(parts.join(":"), KEY_A)).toThrow();
    expect(() => decryptSecret("not-a-valid-payload", KEY_A)).toThrow();
  });

  test("khóa không hợp lệ -> fail closed", () => {
    expect(parseEncryptionKey(undefined)).toBeNull();
    expect(parseEncryptionKey("short")).toBeNull();
    expect(parseEncryptionKey(KEY_A)).not.toBeNull();
    expect(parseEncryptionKey(Buffer.alloc(32, 7).toString("base64"))).not.toBeNull();
    expect(() => encryptSecret("x", "short")).toThrow(/STORAGE_ENCRYPTION_KEY/);
    expect(() => encryptSecret("x", undefined)).toThrow(/STORAGE_ENCRYPTION_KEY/);
  });

  test("maskSecret chỉ lộ 4 ký tự cuối", () => {
    expect(maskSecret("00000000000000000000abcd")).toBe("••••abcd");
    expect(maskSecret("ab")).toBe("••••");
    expect(maskSecret(null)).toBeNull();
  });
});

// ---------------- SSRF endpoint guard ----------------------------

describe("validateStorageEndpoint (SSRF guard)", () => {
  test("https hợp lệ (B2/R2/S3) đều qua", () => {
    expect(validateStorageEndpoint("https://s3.us-east-005.backblazeb2.com").ok).toBe(true);
    expect(validateStorageEndpoint("https://abc123.r2.cloudflarestorage.com").ok).toBe(true);
    expect(validateStorageEndpoint("https://my-bucket.s3.eu-west-1.amazonaws.com").ok).toBe(true);
  });

  test("http bị chặn mặc định, chỉ mở khi allowHttp (dev)", () => {
    expect(validateStorageEndpoint("http://s3.example.com").ok).toBe(false);
    expect(validateStorageEndpoint("http://minio.local:9000", { allowHttp: true }).ok).toBe(false); // .local chặn riêng
    expect(validateStorageEndpoint("http://203.0.113.10:9000", { allowHttp: true }).ok).toBe(true);
  });

  test("localhost / IP private / metadata bị chặn", () => {
    for (const bad of [
      "https://localhost/bucket",
      "https://127.0.0.1/bucket",
      "https://10.0.0.5/bucket",
      "https://172.16.0.9/bucket",
      "https://192.168.1.20/bucket",
      "https://169.254.169.254/latest/meta-data",
      "https://metadata.google.internal/",
      "https://something.local/bucket",
      "https://[::1]/bucket",
    ]) {
      expect(validateStorageEndpoint(bad).ok).toBe(false);
    }
  });

  test("credentials trong URL + port lạ bị chặn; URL rác bị chặn", () => {
    expect(validateStorageEndpoint("https://user:pass@s3.example.com").ok).toBe(false);
    expect(validateStorageEndpoint("https://s3.example.com:8443").ok).toBe(false);
    expect(validateStorageEndpoint("not a url").ok).toBe(false);
    expect(validateStorageEndpoint("ftp://s3.example.com").ok).toBe(false);
  });
});

// ---------------- S3 adapter -------------------------------------

describe("GenericS3Adapter (ký URL offline, không gọi mạng)", () => {
  const baseConfig = {
    providerType: "cloudflare-r2" as const,
    bucket: "manga-storage",
    endpoint: "https://abc123.r2.cloudflarestorage.com",
    region: "auto",
    credentials: { accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" },
  };

  test("presignPut ký đúng host/key và có signature", async () => {
    const adapter = createAdapter(baseConfig);
    const url = await adapter.presignPut({
      key: "mangas/m1/chapters/c1/p0001-abcd1234.jpg",
      contentType: "image/jpeg",
      contentLength: 12345,
    });
    expect(url).toContain("abc123.r2.cloudflarestorage.com");
    expect(url).toContain("mangas/m1/chapters/c1/p0001-abcd1234.jpg");
    expect(url).toContain("X-Amz-Signature=");
  });

  test("presignGet cho B2 dùng endpoint region riêng", async () => {
    const adapter = createAdapter({
      ...baseConfig,
      providerType: "backblaze-b2",
      bucket: "mangareader-storage-02",
      endpoint: "https://s3.us-east-005.backblazeb2.com",
      region: "us-east-005",
    });
    const url = await adapter.presignGet("mangas/m1/covers/cover-x.jpg", 600);
    expect(url).toContain("s3.us-east-005.backblazeb2.com");
    expect(url).toContain("mangas/m1/covers/cover-x.jpg");
  });

  test("thiếu credentials/bucket -> lỗi có code rõ ràng", () => {
    expect(() =>
      createAdapter({ ...baseConfig, credentials: { accessKeyId: "", secretAccessKey: "" } })
    ).toThrow(/Access Key/);
    expect(() => createAdapter({ ...baseConfig, bucket: "" })).toThrow(/bucket/);
  });
});

describe("withRetry + normalizeStorageError", () => {
  test("retry lỗi tạm thời (500) rồi thành công; không retry lỗi auth (403)", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const flaky = async () => {
      calls += 1;
      if (calls < 3) {
        const e: any = new Error("boom");
        e.$metadata = { httpStatusCode: 500 };
        throw e;
      }
      return "ok";
    };
    const res = await withRetry(flaky, {
      attempts: 3,
      baseDelayMs: 1,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(res).toBe("ok");
    expect(calls).toBe(3);
    expect(sleeps.length).toBe(2);

    let authCalls = 0;
    await expect(
      withRetry(async () => {
        authCalls += 1;
        const e: any = new Error("denied");
        e.$metadata = { httpStatusCode: 403 };
        throw e;
      }, { sleep: async () => undefined })
    ).rejects.toThrow("denied");
    expect(authCalls).toBe(1);
  });

  test("phân loại retryable / chuẩn hóa mã lỗi", () => {
    expect(isRetryableStorageError({ $metadata: { httpStatusCode: 503 } })).toBe(true);
    expect(isRetryableStorageError({ $metadata: { httpStatusCode: 429 } })).toBe(true);
    expect(isRetryableStorageError({ name: "ThrottlingException" })).toBe(true);
    expect(isRetryableStorageError({ $metadata: { httpStatusCode: 403 } })).toBe(false);
    expect(isRetryableStorageError({ name: "NoSuchKey" })).toBe(false);

    const auth = normalizeStorageError(
      Object.assign(new Error("SignatureDoesNotMatch"), { $metadata: { httpStatusCode: 403 }, name: "SignatureDoesNotMatch" }),
      "backblaze-b2",
      "Test"
    );
    expect(auth).toBeInstanceOf(StorageProviderError);
    expect(auth.code).toBe("AUTH_FAILED");
    expect(auth.message).not.toContain("test-secret");

    const nf = normalizeStorageError(
      Object.assign(new Error("Not Found"), { $metadata: { httpStatusCode: 404 } }),
      "cloudflare-r2",
      "Head"
    );
    expect(nf.code).toBe("NOT_FOUND");
  });
});

// ---------------- Key prefix attribution (registry, import động) --

describe("provider prefix attribution (env fallback)", () => {
  test("prefix roundtrip + resolve theo id > prefix > mặc định", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
    process.env.SUPABASE_SERVICE_SECRET_KEY ??= "test-service-key";
    const reg = await import("../src/lib/storage/registry");
    expect(reg.withProviderPrefix("backblaze-b2", "mangas/m1/x.jpg")).toBe("p-backblaze-b2/mangas/m1/x.jpg");
    expect(reg.stripProviderPrefix("p-backblaze-b2/mangas/m1/x.jpg")).toBe("mangas/m1/x.jpg");
    expect(reg.stripProviderPrefix("mangas/m1/x.jpg")).toBe("mangas/m1/x.jpg");
    expect(reg.providerCodeFromKey("p-backblaze-b2/mangas/m1/x.jpg")).toBe("backblaze-b2");
    expect(reg.providerCodeFromKey("mangas/m1/x.jpg")).toBeNull();
    // withProviderPrefix idempotent
    expect(reg.withProviderPrefix("backblaze-b2", "p-backblaze-b2/mangas/m1/x.jpg")).toBe(
      "p-backblaze-b2/mangas/m1/x.jpg"
    );

    const providers = [
      { id: "uuid-r2", code: "cloudflare-r2", priority: 1 },
      { id: "uuid-b2", code: "backblaze-b2", priority: 2 },
    ] as any[];
    expect(reg.resolveProviderForKey(providers, "mangas/old.jpg")?.code).toBe("cloudflare-r2");
    expect(reg.resolveProviderForKey(providers, "p-backblaze-b2/mangas/new.jpg")?.code).toBe("backblaze-b2");
    expect(reg.resolveProviderForKey(providers, "p-backblaze-b2/mangas/new.jpg", "uuid-r2")?.code).toBe(
      "cloudflare-r2"
    );
  });
});
