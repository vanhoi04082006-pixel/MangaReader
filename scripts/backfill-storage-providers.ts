// =============================================================
// Backfill storage_provider_id cho cac object cu (idempotent).
//
// Chay sau khi da chay migration 0003 tren Supabase:
//   bun run scripts/backfill-storage-providers.ts          (dry-run)
//   bun run scripts/backfill-storage-providers.ts --apply  (ghi that)
//
// Quy tac attribution (khop runtime):
//   storage_provider_id (neu co) > prefix key `p-<code>/` > provider mac dinh (R2).
// Chi dong vao cac row storage_provider_id IS NULL -> chay lai nhieu
// lan van an toan (resume duoc), khong doi key, khong dung object nao.
// Sau backfill: sync dung luong tung kho (tu DB) de counters khop tong thuc.
// Exit: 0 = OK, 2 = BLOCKED (chua chay migration 0003).
// =============================================================

import { supabase } from "../src/lib/supabase";
import { fetchAllRows, chunkKeysForUrl } from "../src/lib/postgrest-chunk";
import {
  getDbModeStatus,
  ensureEnvProvidersSeeded,
  listProviders,
  providerCodeFromKey,
  defaultProvider,
} from "../src/lib/storage/registry";
import { syncProviderUsage } from "../src/lib/storage/manager";

const apply = process.argv.includes("--apply");

async function main() {
  const status = await getDbModeStatus(true);
  if (!status.providersTable || !status.providerIdColumn) {
    console.error(
      "[backfill] BLOCKED: Chưa có bảng storage_providers / cột storage_objects.storage_provider_id.\n" +
        "Hãy mở Supabase Dashboard → SQL Editor → dán toàn bộ supabase/migrations/0003_multi_storage.sql → Run, rồi chạy lại script này."
    );
    process.exit(2);
  }

  await ensureEnvProvidersSeeded();
  const providers = await listProviders({ fresh: true });
  const fallback = defaultProvider(providers);
  if (!fallback) {
    console.error("[backfill] BLOCKED: Chưa cấu hình được provider nào (kiểm tra R2_* trong .env).");
    process.exit(2);
  }
  console.log(
    `[backfill] Chế độ: ${apply ? "APPLY" : "DRY-RUN"} | providers: ${providers
      .map((p) => `${p.code}(#${p.priority})`)
      .join(", ")} | mặc định: ${fallback.code}`
  );

  const rows = await fetchAllRows<any>(
    (from, to) =>
      supabase
        .from("storage_objects")
        .select("object_key, file_size, status, storage_provider_id")
        .order("object_key", { ascending: true })
        .range(from, to),
    "đọc storage_objects để backfill"
  );

  const groups = new Map<string, { keys: string[]; bytes: number }>();
  let alreadyAssigned = 0;
  for (const r of rows) {
    if (r.storage_provider_id) {
      alreadyAssigned += 1;
      continue;
    }
    const code = providerCodeFromKey(r.object_key);
    const target =
      (code ? providers.find((p) => p.code === code) : undefined) ?? fallback;
    const g = groups.get(target.id) ?? { keys: [], bytes: 0 };
    g.keys.push(r.object_key);
    g.bytes += Number(r.file_size ?? 0) || 0;
    groups.set(target.id, g);
  }

  console.log(`[backfill] Đã có provider: ${alreadyAssigned} | Chưa gán: ${rows.length - alreadyAssigned}`);
  for (const [providerId, g] of groups) {
    const p = providers.find((x) => x.id === providerId);
    console.log(`[backfill]  -> ${p?.code ?? providerId}: ${g.keys.length} objects (${g.bytes} bytes)`);
  }

  if (!apply) {
    console.log("[backfill] Dry-run hoàn tất — chạy lại với --apply để ghi.");
    return;
  }

  let updated = 0;
  for (const [providerId, g] of groups) {
    for (const chunk of chunkKeysForUrl(g.keys)) {
      const { error, count } = await supabase
        .from("storage_objects")
        .update({ storage_provider_id: providerId }, { count: "exact" })
        .in("object_key", chunk)
        .is("storage_provider_id", null);
      if (error) throw new Error(`Cập nhật provider thất bại: ${error.message}`);
      updated += count ?? 0;
    }
  }
  console.log(`[backfill] Đã gán storage_provider_id cho ${updated} objects.`);

  // Dong bo counters tung kho tu DB (ground truth) sau backfill
  for (const p of providers) {
    if (p.source !== "db") continue;
    const res = await syncProviderUsage(p.id, { scanBucket: false });
    console.log(
      `[backfill] Sync ${p.code}: managed=${res.managedBytes} bytes, count=${res.managedCount}`
    );
  }

  // Kiem tra sau backfill: dem lai theo provider
  const after = await fetchAllRows<any>(
    (from, to) =>
      supabase
        .from("storage_objects")
        .select("storage_provider_id, file_size, status")
        .order("object_key", { ascending: true })
        .range(from, to),
    "kiểm tra sau backfill"
  );
  const tally = new Map<string, { n: number; bytes: number }>();
  let unassigned = 0;
  for (const r of after) {
    if (!r.storage_provider_id) {
      unassigned += 1;
      continue;
    }
    const t = tally.get(r.storage_provider_id) ?? { n: 0, bytes: 0 };
    if (r.status === "CONFIRMED") {
      t.n += 1;
      t.bytes += Number(r.file_size ?? 0) || 0;
    }
    tally.set(r.storage_provider_id, t);
  }
  console.log(`[backfill] Sau backfill: chưa gán=${unassigned}`);
  for (const [providerId, t] of tally) {
    const p = providers.find((x) => x.id === providerId);
    console.log(`[backfill]  ${p?.code ?? providerId}: CONFIRMED ${t.n} objects (${t.bytes} bytes)`);
  }
  console.log("[backfill] Hoàn tất.");
}

main().catch((err) => {
  console.error("[backfill] Lỗi:", err instanceof Error ? err.message : err);
  process.exit(1);
});
