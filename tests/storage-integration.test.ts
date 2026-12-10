// =============================================================
// Integration tests — Multi-Storage tren storage THAT (R2/B2).
//
// Chi chay khi STORAGE_REAL_TESTS=1 (can R2_*/B2_* trong .env).
// Mac dinh: SKIP co ghi chu ro rang (khong bao PASS gia).
// Cac object test tao ra deu duoc xoa sach o finally.
//
// Chay: STORAGE_REAL_TESTS=1 bun test tests/storage-integration.test.ts
// (Tren PowerShell: $env:STORAGE_REAL_TESTS="1"; bun test tests/storage-integration.test.ts)
// =============================================================

import { describe, test, expect, afterAll } from "bun:test";
import { randomBytes } from "node:crypto";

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

const RUN_REAL = process.env.STORAGE_REAL_TESTS === "1";

const describeReal = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  console.warn(
    "[storage-integration] SKIPPED: đặt STORAGE_REAL_TESTS=1 (và cấu hình R2_*/B2_*) để chạy với storage thật. Đây KHÔNG phải PASS."
  );
}

describeReal("Multi-Storage tren storage that (R2/B2)", () => {
  test("put/head/presigned-GET/list/copy/delete tren tung provider + copy lien kho + don dep", async () => {
    // (timeout 120s o cuoi test — thao tac mang that cham hon mac dinh 5s cua bun test)
    const { getAdapter, listProviders } = await import("../src/lib/storage/registry");
    const { copyBetween } = await import("../src/lib/storage/manager");

    const providers = await listProviders({ fresh: true });
    expect(providers.length).toBeGreaterThanOrEqual(1);

    const prefix = `mangas/_multi-storage-it/${Date.now()}-${randomBytes(4).toString("hex")}`;
    const body = Buffer.from("storage-integration-test", "utf8");
    const created: Array<{ providerId: string; key: string }> = [];

    try {
      for (const provider of providers) {
        const adapter = await getAdapter(provider);
        const conn = await adapter.testConnection();
        expect(conn.bucketExists).toBe(true);

        const key = `${prefix}/${provider.code}-a.txt`;
        await adapter.putObject({ key, body, contentType: "text/plain" });
        created.push({ providerId: provider.id, key });

        const head = await adapter.headObject(key);
        expect(head?.contentLength).toBe(body.length);

        const url = await adapter.presignGet(key, 300);
        const fetched = Buffer.from(await (await fetch(url)).arrayBuffer());
        expect(fetched.equals(body)).toBe(true);

        const listed = await adapter.listObjectsPage({ prefix, maxKeys: 100 });
        expect(listed.keys).toContain(key);
      }

      if (providers.length >= 2) {
        const [src, dest] = providers;
        const srcKey = `${prefix}/${src.code}-a.txt`;
        const destKey = `${prefix}/${dest.code}-from-${src.code}.txt`;
        await copyBetween({
          srcKey,
          srcProviderId: src.id,
          destKey,
          destProviderId: dest.id,
          contentType: "text/plain",
        });
        created.push({ providerId: dest.id, key: destKey });
        const destAdapter = await getAdapter(dest);
        const head = await destAdapter.headObject(destKey);
        expect(head?.contentLength).toBe(body.length);
      }
    } finally {
      for (const c of created) {
        const p = providers.find((x) => x.id === c.providerId);
        if (!p) continue;
        try {
          const adapter = await getAdapter(p);
          await adapter.deleteObjects([c.key]);
        } catch {
          /* kiểm tra ở bước verify bên dưới */
        }
      }
    }

    for (const provider of providers) {
      const adapter = await getAdapter(provider);
      const remaining = await adapter.listObjectsPage({ prefix, maxKeys: 100 });
      expect(remaining.keys).toEqual([]);
    }
  }, 120_000);

  test("routing: kho ưu tiên bị ép đầy (ngưỡng < dung lượng thực) -> tự chuyển B2; tất cả đầy -> 507", async () => {
    const { acquireUploadSlot, invalidateUsageCache } = await import("../src/lib/storage/manager");
    const {
      getDbModeStatus,
      invalidateRegistryCache,
      listProviders,
    } = await import("../src/lib/storage/registry");

    const providers = await listProviders({ fresh: true });
    const codes = providers.map((p) => p.code);
    if (!codes.includes("cloudflare-r2") || !codes.includes("backblaze-b2")) {
      console.warn("[storage-integration] SKIP routing test: cần cả R2 và B2.");
      return;
    }

    const dbStatus = await getDbModeStatus(true);
    const TINY_THRESHOLD = 1048; // ~1KB: nhỏ hơn dung lượng dùng thật của R2 và nhỏ hơn file 5000B
    const savedR2 = process.env.R2_MAX_STORAGE_GB;
    const savedB2 = process.env.B2_MAX_STORAGE_GB;
    const savedThresholds = new Map<string, number>();

    async function forceThreshold(code: string, bytes: number) {
      if (dbStatus.dbMode) {
        const { supabase } = await import("../src/lib/supabase");
        const row = providers.find((p) => p.code === code)!;
        if (!savedThresholds.has(row.id)) savedThresholds.set(row.id, row.thresholdBytes);
        const { error } = await supabase
          .from("storage_providers")
          .update({ threshold_bytes: bytes })
          .eq("id", row.id);
        if (error) throw new Error(`forceThreshold(${code}) failed: ${error.message}`);
      }
      invalidateRegistryCache();
      invalidateUsageCache();
    }

    try {
      // Ép ngưỡng R2 xuống ~1KB: dung lượng R2 thật đã vượt xa -> không thể nhận thêm
      if (dbStatus.dbMode) {
        await forceThreshold("cloudflare-r2", TINY_THRESHOLD);
      } else {
        process.env.R2_MAX_STORAGE_GB = "0.000001";
        invalidateRegistryCache();
        invalidateUsageCache();
      }
      const slot = await acquireUploadSlot(5000);
      expect(slot.provider.code).toBe("backblaze-b2");
      if (!dbStatus.dbMode) {
        // Env fallback mới cần prefix key để định tuyến bền qua restart
        expect(slot.keyFor("mangas/m1/chapters/c1/p0001-test.jpg")).toBe(
          "p-backblaze-b2/mangas/m1/chapters/c1/p0001-test.jpg"
        );
      }
      await slot.release();

      // Ép cả B2 đầy -> từ chối 507 an toàn, không ghi đè
      if (dbStatus.dbMode) {
        await forceThreshold("backblaze-b2", TINY_THRESHOLD);
      } else {
        process.env.B2_MAX_STORAGE_GB = "0.000001";
        invalidateRegistryCache();
        invalidateUsageCache();
      }
      await expect(acquireUploadSlot(5000)).rejects.toThrow(/đầy/i);
    } finally {
      // Khôi phục ngưỡng gốc trong mọi trường hợp
      if (savedR2 === undefined) delete process.env.R2_MAX_STORAGE_GB;
      else process.env.R2_MAX_STORAGE_GB = savedR2;
      if (savedB2 === undefined) delete process.env.B2_MAX_STORAGE_GB;
      else process.env.B2_MAX_STORAGE_GB = savedB2;
      if (dbStatus.dbMode && savedThresholds.size > 0) {
        const { supabase } = await import("../src/lib/supabase");
        for (const [id, thr] of savedThresholds) {
          await supabase.from("storage_providers").update({ threshold_bytes: thr }).eq("id", id);
        }
      }
      invalidateRegistryCache();
      invalidateUsageCache();
    }
  }, 120_000);
});
