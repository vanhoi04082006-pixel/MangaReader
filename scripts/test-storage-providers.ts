// =============================================================
// Kiem thu storage that (R2 + B2 neu da cau hinh):
//   testConnection -> PUT object nho -> HEAD -> presigned GET doc lai
//   -> list -> copy cung kho -> copy lien kho (neu co >= 2 kho)
//   -> xoa sach + HEAD lai ky vong null.
// Mọi object test đều bị xóa ở finally. Khong in credentials.
// Chay: bun run scripts/test-storage-providers.ts
// =============================================================

import { randomBytes } from "node:crypto";
import { getAdapter, listProviders } from "../src/lib/storage/registry";
import { copyBetween } from "../src/lib/storage/manager";

const PREFIX = `mangas/_multi-storage-smoke/${Date.now()}-${randomBytes(4).toString("hex")}`;

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

async function main() {
  const providers = await listProviders({ fresh: true });
  if (providers.length === 0) {
    console.error("[smoke] BLOCKED: Chưa cấu hình provider nào (R2_* / B2_* trong .env).");
    process.exit(2);
  }
  console.log(`[smoke] Providers: ${providers.map((p) => `${p.code} (${p.providerType}, bucket=${p.bucket})`).join(", ")}`);

  const created: Array<{ providerId: string; key: string }> = [];
  const body = Buffer.from(`mangareader multi-storage smoke ${new Date().toISOString()}`, "utf8");

  try {
    for (const provider of providers) {
      const adapter = await getAdapter(provider);
      const tag = `[${provider.code}]`;

      const conn = await adapter.testConnection().catch((e) => {
        throw new Error(`${tag} testConnection: ${e instanceof Error ? e.message : String(e)}`);
      });
      check(`${tag} testConnection`, conn.bucketExists, `bucket=${provider.bucket}`);

      const key = `${PREFIX}/${provider.code}-a.txt`;
      await adapter.putObject({ key, body, contentType: "text/plain" });
      created.push({ providerId: provider.id, key });

      const head = await adapter.headObject(key);
      check(`${tag} HEAD sau PUT`, head?.contentLength === body.length, `size=${head?.contentLength}`);

      const url = await adapter.presignGet(key, 300);
      const fetched = Buffer.from(await (await fetch(url)).arrayBuffer());
      check(`${tag} presigned GET doc dung noi dung`, fetched.equals(body));

      const listed = await adapter.listObjectsPage({ prefix: PREFIX, maxKeys: 100 });
      check(`${tag} list thay object vua ghi`, listed.keys.includes(key));

      const copyKey = `${PREFIX}/${provider.code}-copy.txt`;
      await adapter.copyObject(key, copyKey);
      created.push({ providerId: provider.id, key: copyKey });
      const headCopy = await adapter.headObject(copyKey);
      check(`${tag} copy cung kho + HEAD`, headCopy?.contentLength === body.length);
    }

    if (providers.length >= 2) {
      const [src, dest] = providers;
      const srcAdapter = await getAdapter(src);
      const srcKey = `${PREFIX}/${src.code}-a.txt`;
      const destKey = `${PREFIX}/${dest.code}-from-${src.code}.txt`;
      await copyBetween({
        srcKey,
        srcProviderId: src.id,
        destKey,
        destProviderId: dest.id,
        contentType: "text/plain",
      });
      created.push({ providerId: dest.id, key: destKey });
      const destAdapter = await getAdapter(dest);
      const headDest = await destAdapter.headObject(destKey);
      check(
        `[cross] copy ${src.code} -> ${dest.code} + verify size`,
        headDest?.contentLength === body.length,
        `size=${headDest?.contentLength}`
      );
      const url = await destAdapter.presignGet(destKey, 300);
      const fetched = Buffer.from(await (await fetch(url)).arrayBuffer());
      check(`[cross] doc object da copy tren ${dest.code}`, fetched.equals(body));
    } else {
      console.log("SKIP [cross] copy lien kho — chỉ có 1 provider được cấu hình.");
    }
  } finally {
    // Don dep: xoa moi object test tren dung provider cua no
    for (const c of created) {
      try {
        const p = providers.find((x) => x.id === c.providerId);
        if (!p) continue;
        const adapter = await getAdapter(p);
        await adapter.deleteObjects([c.key]);
      } catch {
        /* bo qua — se bao o buoc xoa cuoi */
      }
    }
  }

  // Verify da xoa sach
  for (const provider of providers) {
    const adapter = await getAdapter(provider);
    const remaining = await adapter.listObjectsPage({ prefix: PREFIX, maxKeys: 100 });
    check(`[${provider.code}] don dep sau test`, remaining.keys.length === 0, remaining.keys.join(", "));
  }

  console.log(failures === 0 ? "[smoke] TẤT CẢ PASS" : `[smoke] ${failures} FAIL`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("[smoke] Lỗi:", err instanceof Error ? err.message : err);
  process.exit(1);
});
