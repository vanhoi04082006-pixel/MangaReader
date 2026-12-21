// =============================================================
// Multi-Storage — StorageManager
//
// Diem vao duy nhat cho moi thao tac luu tru cua ung dung.
// Trach nhiem:
//  - Chon kho cho upload moi (router strategy) + reserve dung luong
//    (DB mode: RPC atomic; env fallback: ledger trong tien trinh).
//  - Presign PUT/GET, PUT proxy, HEAD verify, delete theo nhom
//    provider, copy trong/cross kho.
//  - Tinh dung luong tung kho tu storage_objects (ground truth),
//    dong bo vao cot used/reserved/object_count o DB mode.
//  - Health check + ghi operation log.
// Khong chua SQL/PostgREST truc tiep ngoai viec doc storage_objects
// de tinh dung luong (pattern fetchAllRows san co).
// =============================================================

import { supabase } from "@/lib/supabase";
import { ApiError } from "@/lib/api";
import { fetchAllRows } from "@/lib/postgrest-chunk";
import { getEnv } from "@/lib/env";
import {
  getAdapter,
  getDbModeStatus,
  getProviderByIdOrCode,
  getStrategy,
  listProviders,
  lookupProviderIdsByKeys,
  providerCodeFromKey,
  resolveProviderForKey,
  stripProviderPrefix,
  withProviderPrefix,
  invalidateRegistryCache,
  type ResolvedProvider,
} from "./registry";
import {
  InMemoryReservationLedger,
  computeProviderStatus,
  selectProvider,
  type ProviderCapacity,
} from "./router";
import {
  StorageProviderError,
  type ProviderConnectionConfig,
  type ProviderStatus,
  type StorageProviderAdapter,
} from "./types";
import { createAdapter } from "./s3-adapter";

// ---------------- Usage computation -----------------------------

const FRESH_PENDING_MS = 24 * 3600 * 1000;
const USAGE_CACHE_TTL_MS = 30_000;

export interface ProviderUsage {
  confirmedBytes: number;
  confirmedCount: number;
  freshPendingBytes: number;
  freshPendingCount: number;
  deletePendingBytes: number;
  deletePendingCount: number;
}

interface StorageRowLite {
  object_key: string;
  file_size: number | string | null;
  status: string;
  created_at: string | null;
  storage_provider_id?: string | null;
}

let usageCache: { at: number; value: Map<string, ProviderUsage> } | null = null;

export function invalidateUsageCache(): void {
  usageCache = null;
  invalidateRegistryCache();
}

async function fetchStorageRowsForUsage(): Promise<StorageRowLite[]> {
  const status = await getDbModeStatus();
  const cols = status.providerIdColumn
    ? "object_key, file_size, status, created_at, storage_provider_id"
    : "object_key, file_size, status, created_at";
  return fetchAllRows<StorageRowLite>(
    (from, to) =>
      (supabase.from("storage_objects") as any)
        .select(cols)
        .order("object_key", { ascending: true })
        .range(from, to),
    "đọc storage_objects (tính dung lượng theo kho)"
  );
}

/** Attribution: provider_id (neu co) > prefix key > provider mac dinh. */
export function attributeUsage(
  rows: StorageRowLite[],
  providers: ResolvedProvider[]
): Map<string, ProviderUsage> {
  const out = new Map<string, ProviderUsage>();
  const blank = (): ProviderUsage => ({
    confirmedBytes: 0,
    confirmedCount: 0,
    freshPendingBytes: 0,
    freshPendingCount: 0,
    deletePendingBytes: 0,
    deletePendingCount: 0,
  });
  for (const p of providers) out.set(p.id, blank());
  const now = Date.now();
  for (const r of rows) {
    const provider = resolveProviderForKey(providers, r.object_key, r.storage_provider_id ?? null);
    if (!provider) continue;
    let u = out.get(provider.id);
    if (!u) {
      u = blank();
      out.set(provider.id, u);
    }
    const size = Number(r.file_size ?? 0) || 0;
    if (r.status === "CONFIRMED") {
      u.confirmedBytes += size;
      u.confirmedCount += 1;
    } else if (r.status === "PENDING") {
      const createdMs = r.created_at ? new Date(r.created_at).getTime() : 0;
      if (now - createdMs < FRESH_PENDING_MS) {
        u.freshPendingBytes += size;
        u.freshPendingCount += 1;
      }
    } else if (r.status === "DELETE_PENDING") {
      u.deletePendingBytes += size;
      u.deletePendingCount += 1;
    }
  }
  return out;
}

export async function getUsageByProvider(force = false): Promise<Map<string, ProviderUsage>> {
  if (!force && usageCache && Date.now() - usageCache.at < USAGE_CACHE_TTL_MS) {
    return usageCache.value;
  }
  const providers = await listProviders({ fresh: force });
  const rows = await fetchStorageRowsForUsage();
  const value = attributeUsage(rows, providers);
  usageCache = { at: Date.now(), value };
  return value;
}

// ---------------- Reservation ledger (env fallback) --------------

let ledger: InMemoryReservationLedger | null = null;
let ledgerProviders: ResolvedProvider[] = [];
let roundRobinCounter = 0;

function getLedger(providers: ResolvedProvider[]): InMemoryReservationLedger {
  ledgerProviders = providers;
  if (!ledger) {
    ledger = new InMemoryReservationLedger(() =>
      ledgerProviders.map((p) => toCapacity(p, null))
    );
  }
  return ledger;
}

// ---------------- Provider <-> Capacity --------------------------

export function toCapacity(p: ResolvedProvider, usage: ProviderUsage | null): ProviderCapacity {
  // DB mode: reserved_bytes tren row la so da reserve qua RPC (ground truth cho phan dang cho).
  // Env mode: usage.freshPendingBytes tinh tu storage_objects.
  // DB mode: reserved RPC + row PENDING con tuoi (upload dang bay). Presign
  // giai phong reservation ngay sau khi co row PENDING, nen phai cong phan nay
  // de khong mo cua cho upload dong thoi vuot nguong.
  const reserved =
    p.source === "db"
      ? p.reservedBytes + (usage?.freshPendingBytes ?? 0)
      : usage?.freshPendingBytes ?? p.reservedBytes;
  return {
    id: p.id,
    code: p.code,
    priority: p.priority,
    enabled: p.enabled,
    readOnly: p.readOnly,
    mediaPurpose: p.mediaPurpose,
    healthStatus: p.healthStatus,
    usedBytes: usage ? usage.confirmedBytes : p.usedBytes,
    reservedBytes: reserved,
    thresholdBytes: p.thresholdBytes,
    quotaBytes: p.quotaBytes,
    freeQuotaBytes: p.freeQuotaBytes,
  };
}

/** Provider kem usage da lam day (used/reserved/objectCount) — dung cho router + UI. */
export async function listProvidersWithUsage(): Promise<ResolvedProvider[]> {
  const providers = await listProviders();
  const usage = await getUsageByProvider();
  return providers.map((p) => {
    const u = usage.get(p.id);
    if (!u) return p;
    return {
      ...p,
      usedBytes: u.confirmedBytes,
      reservedBytes:
        p.source === "db" ? p.reservedBytes : u.freshPendingBytes,
      objectCount: u.confirmedCount,
    };
  });
}

export async function getTotalThresholdBytes(): Promise<number> {
  const providers = await listProviders();
  return providers
    .filter((p) => p.enabled)
    .reduce((s, p) => s + p.thresholdBytes, 0);
}

export async function getStorageOverview() {
  const providers = await listProvidersWithUsage();
  const status = await getDbModeStatus();
  const strategy = await getStrategy();

  // Dang co operation SYNC/MIGRATE chay khong (chi khi co bang operations)
  const syncing = new Set<string>();
  if (status.providersTable) {
    try {
      const { data } = await supabase
        .from("storage_operations")
        .select("source_provider_id, dest_provider_id, status")
        .eq("status", "RUNNING")
        .in("type", ["SYNC", "MIGRATE"])
        .limit(100);
      for (const op of data ?? []) {
        if (op.source_provider_id) syncing.add(op.source_provider_id);
        if (op.dest_provider_id) syncing.add(op.dest_provider_id);
      }
    } catch {
      /* bang operations chua co — bo qua */
    }
  }

  const rows = providers.map((p) => {
    const cap = toCapacity(p, null);
    const st: ProviderStatus = computeProviderStatus({
      ...cap,
      synchronizing: syncing.has(p.id),
    });
    return { provider: p, status: st };
  });

  const sum = (fn: (p: ResolvedProvider) => number) =>
    providers.reduce((s, p) => s + fn(p), 0);

  return {
    providers: rows,
    strategy,
    dbMode: status.dbMode,
    summary: {
      totalProviders: providers.length,
      activeProviders: rows.filter((r) => r.status === "healthy" || r.status === "unknown").length,
      nearlyFullProviders: rows.filter((r) => r.status === "nearly_full").length,
      fullProviders: rows.filter((r) => r.status === "full").length,
      errorProviders: rows.filter((r) => r.status === "error").length,
      disabledProviders: rows.filter((r) => r.status === "disabled").length,
      totalFreeQuotaBytes: sum((p) => p.freeQuotaBytes),
      totalQuotaBytes: sum((p) => p.quotaBytes),
      totalThresholdBytes: sum((p) => p.thresholdBytes),
      totalUsedBytes: sum((p) => p.usedBytes),
      totalReservedBytes: sum((p) => p.reservedBytes),
      totalAvailableBytes: providers.reduce(
        (s, p) => s + Math.max(0, p.thresholdBytes - p.usedBytes - p.reservedBytes),
        0
      ),
      totalObjects: sum((p) => p.objectCount),
    },
  };
}

// ---------------- Reserve / confirm / release ---------------------

export interface UploadSlot {
  provider: ResolvedProvider;
  /** Key cuoi cung de luu (da gan prefix neu can o env fallback). */
  keyFor: (baseKey: string) => string;
  confirm: (declaredBytes: number, actualBytes?: number) => Promise<void>;
  release: () => Promise<void>;
}

async function rpcReserve(providerId: string, bytes: number): Promise<boolean> {
  const { data, error } = await supabase.rpc("storage_reserve", {
    p_provider_id: providerId,
    p_bytes: bytes,
  });
  if (error) {
    // RPC chua co (migration chua chay day du) -> coi nhu khong reserve duoc o DB,
    // caller se fallback ledger trong tien trinh.
    console.warn("[storage-manager] storage_reserve loi:", error.message);
    return false;
  }
  return data === true;
}

async function rpcConfirm(providerId: string, declared: number, actual: number): Promise<void> {
  const { error } = await supabase.rpc("storage_confirm_reservation", {
    p_provider_id: providerId,
    p_declared: declared,
    p_actual: actual,
  });
  if (error) console.warn("[storage-manager] storage_confirm_reservation loi:", error.message);
}

async function rpcRelease(providerId: string, bytes: number): Promise<void> {
  const { error } = await supabase.rpc("storage_release_reservation", {
    p_provider_id: providerId,
    p_bytes: bytes,
  });
  if (error) console.warn("[storage-manager] storage_release_reservation loi:", error.message);
}

async function rpcAdjustUsed(providerId: string, delta: number): Promise<void> {
  const { error } = await supabase.rpc("storage_adjust_used", {
    p_provider_id: providerId,
    p_delta: delta,
  });
  if (error) console.warn("[storage-manager] storage_adjust_used loi:", error.message);
}

export async function acquireUploadSlot(
  sizeBytes: number,
  opts: { providerId?: string; providerCode?: string; mediaPurpose?: "manga" | "video" } = {}
): Promise<UploadSlot> {
  const status = await getDbModeStatus();
  const manual = Boolean(opts.providerId || opts.providerCode);
  const strategy = manual ? "manual" : await getStrategy();
  const excluded = new Set<string>();
  let lastProviders: ResolvedProvider[] = [];

  // Vong lap thu lai khi reserve that bai do race (provider vua day boi request song song).
  for (let attempt = 0; attempt < 4; attempt++) {
    const all = await listProvidersWithUsage();
    lastProviders = all;
    const usage = await getUsageByProvider();
    const capsProviders = all.filter((p) => !excluded.has(p.id));
    const caps = capsProviders.map((p) => {
      const c = toCapacity(p, usage.get(p.id) ?? null);
      // Env mode: cong them reserve tam trong tien trinh vao reservedBytes de chon dung.
      if (p.source !== "db") {
        c.reservedBytes += getLedger(all).extraReservedBytes(p.id);
      }
      return c;
    });

    const chosenCap = selectProvider(caps, sizeBytes, strategy, {
      providerId: opts.providerId,
      providerCode: opts.providerCode,
      roundRobinCounter,
      mediaPurpose: opts.mediaPurpose,
    });
    if (!chosenCap) break;

    const provider = all.find((p) => p.id === chosenCap.id);
    if (!provider) break;

    let reserved = false;
    if (status.dbMode && provider.source === "db") {
      reserved = await rpcReserve(provider.id, sizeBytes);
      if (!reserved) {
        // Co the do RPC chua co hoac race day: thu ledger trong tien trinh lam lop 2
        // NHUNG chi khi khong phai manual (manual ma reserve fail = tu choi, tranh ghi de).
        if (!manual && attempt === 0) {
          reserved = getLedger(all).tryReserve(provider.id, sizeBytes);
        }
      }
    } else {
      reserved = getLedger(all).tryReserve(provider.id, sizeBytes);
    }

    if (reserved) {
      roundRobinCounter += 1;
      let settled = false;
      const slot: UploadSlot = {
        provider,
        keyFor: (baseKey: string) => {
          if (status.dbMode) return baseKey;
          const def = [...all].sort((a, b) => a.priority - b.priority).find((p) => p.enabled) ?? all[0];
          if (!def || def.code === provider.code) return stripProviderPrefix(baseKey);
          return withProviderPrefix(provider.code, baseKey);
        },
        confirm: async (declaredBytes: number, actualBytes?: number) => {
          if (settled) return;
          settled = true;
          if (status.dbMode && provider.source === "db") {
            await rpcConfirm(provider.id, declaredBytes, actualBytes ?? declaredBytes);
          }
          getLedger(all).confirm(provider.id, declaredBytes);
          invalidateUsageCache();
        },
        release: async () => {
          if (settled) return;
          settled = true;
          if (status.dbMode && provider.source === "db") {
            await rpcRelease(provider.id, sizeBytes);
          }
          getLedger(all).release(provider.id, sizeBytes);
        },
      };
      return slot;
    }

    excluded.add(provider.id);
    if (manual) break;
  }

  const totalThreshold = lastProviders
    .filter((p) => p.enabled)
    .reduce((s, p) => s + p.thresholdBytes, 0);
  const totalUsed = lastProviders.reduce((s, p) => s + p.usedBytes + p.reservedBytes, 0);
  const gb = (b: number) => (b / 1024 / 1024 / 1024).toFixed(2);
  throw new ApiError(
    `Tất cả kho lưu trữ đã đầy hoặc không khả dụng. Tổng ngưỡng cho phép ~${gb(totalThreshold)}GB, ` +
      `đã dùng ~${gb(totalUsed)}GB. Hãy dọn dẹp file mồ côi hoặc thêm kho lưu trữ mới trong Quản lý lưu trữ.`,
    507,
    "quota_exceeded"
  );
}

/**
 * Cap nhat counters sau khi metadata cua cac object da bi xoa that su
 * (confirm/reserved -> tru khoi used/reserved o DB mode).
 * objects: anh chup TRUOC khi xoa metadata (ke ca providerId neu co).
 */
export async function applyDeletedObjectsCounters(
  objects: Array<{ key: string; status: string; fileSize: number; storageProviderId?: string | null }>
): Promise<void> {
  if (objects.length === 0) return;
  const status = await getDbModeStatus();
  invalidateUsageCache();
  if (!status.dbMode) return;
  const providers = await listProviders();
  // Cung ly do nhu confirmFinalizedObjects: xac dinh provider that theo key.
  const dbIds = await lookupProviderIdsByKeys(objects.filter((o) => !o.storageProviderId).map((o) => o.key));
  const deltas = new Map<string, { used: number; reserved: number }>();
  for (const o of objects) {
    const p = resolveProviderForKey(providers, o.key, o.storageProviderId ?? dbIds.get(o.key) ?? null);
    if (!p || p.source !== "db") continue;
    const cur = deltas.get(p.id) ?? { used: 0, reserved: 0 };
    if (o.status === "CONFIRMED") cur.used -= o.fileSize;
    else if (o.status === "PENDING") cur.reserved -= o.fileSize;
    deltas.set(p.id, cur);
  }
  for (const [providerId, d] of deltas) {
    if (d.used !== 0) await rpcAdjustUsed(providerId, d.used);
    if (d.reserved !== 0) await rpcRelease(providerId, -d.reserved);
  }
}

/**
 * Xac nhan cac object vua finalize (PENDING -> CONFIRMED):
 * DB mode goi RPC confirm theo tong theo provider (reserved -= declared, used += actual);
 * env mode chi nha ledger trong tien trinh (so lieu dung luong tu DB se tu nhat theo status).
 * Chi goi cho object co trang thai TRUOC finalize la PENDING (tranh cong dem khi finalize lai).
 */
export async function confirmFinalizedObjects(
  objects: Array<{ key: string; fileSize: number; storageProviderId?: string | null }>
): Promise<void> {
  if (objects.length === 0) return;
  const status = await getDbModeStatus();
  const providers = await listProviders();
  // DB mode: key khong mang tien to provider -> tra provider THAT tu storage_objects
  // (truoc day thieu buoc nay nen used_bytes bi cong nham vao kho mac dinh).
  const dbIds = status.dbMode
    ? await lookupProviderIdsByKeys(objects.filter((o) => !o.storageProviderId).map((o) => o.key))
    : new Map<string, string>();
  const byProvider = new Map<string, number>();
  for (const o of objects) {
    const p = resolveProviderForKey(providers, o.key, o.storageProviderId ?? dbIds.get(o.key) ?? null);
    if (!p) continue;
    if (p.source !== "db") getLedger(providers).confirm(p.id, o.fileSize);
    byProvider.set(p.id, (byProvider.get(p.id) ?? 0) + o.fileSize);
  }
  if (status.dbMode) {
    for (const [providerId, total] of byProvider) {
      const p = providers.find((x) => x.id === providerId);
      if (p?.source === "db" && total > 0) await rpcConfirm(providerId, total, total);
    }
  }
  invalidateUsageCache();
}

/** Dieu chinh used_bytes truc tiep (vd copy server-side tao object CONFIRMED moi). */
export async function adjustUsedByKey(
  key: string,
  providerId: string | null | undefined,
  deltaBytes: number
): Promise<void> {
  const status = await getDbModeStatus();
  invalidateUsageCache();
  if (!status.dbMode || deltaBytes === 0) return;
  const providers = await listProviders();
  const p = resolveProviderForKey(providers, key, providerId ?? null);
  if (!p || p.source !== "db") return;
  await rpcAdjustUsed(p.id, deltaBytes);
}

// ---------------- Object operations -------------------------------

export async function presignPutFor(
  provider: ResolvedProvider,
  params: { key: string; contentType: string; contentLength?: number; expiresIn?: number }
): Promise<string> {
  const adapter = await getAdapter(provider);
  return adapter.presignPut(params);
}

export async function headForKey(
  key: string,
  providerId?: string | null
): Promise<Awaited<ReturnType<StorageProviderAdapter["headObject"]>>> {
  const providers = await listProviders();
  let effectiveId = providerId ?? null;
  if (!effectiveId) {
    const byId = await lookupProviderIdsByKeys([key]);
    effectiveId = byId.get(key) ?? null;
  }
  const provider = resolveProviderForKey(providers, key, effectiveId);
  if (!provider) return null;
  const adapter = await getAdapter(provider);
  return adapter.headObject(key);
}

export async function presignGetManyForKeys(
  items: Array<{ key: string; providerId?: string | null }> | string[]
): Promise<string[]> {
  const normalized: Array<{ key: string; providerId?: string | null }> =
    typeof items[0] === "string" ? (items as string[]).map((k) => ({ key: k })) : (items as Array<{ key: string; providerId?: string | null }>);
  if (normalized.length === 0) return [];
  const providers = await listProviders();
  const dbIds = await lookupProviderIdsByKeys(normalized.map((i) => i.key));
  const groups = new Map<string, { provider: ResolvedProvider; indexes: number[] }>();
  normalized.forEach((item, idx) => {
    const provider = resolveProviderForKey(providers, item.key, item.providerId ?? dbIds.get(item.key) ?? null);
    if (!provider) return;
    const g = groups.get(provider.id) ?? { provider, indexes: [] };
    g.indexes.push(idx);
    groups.set(provider.id, g);
  });
  const out: string[] = new Array(normalized.length).fill("");
  await Promise.all(
    [...groups.values()].map(async ({ provider, indexes }) => {
      const adapter = await getAdapter(provider);
      const urls = await Promise.all(
        indexes.map((i) => adapter.presignGet(normalized[i].key, getEnv().signedUrlExpiry))
      );
      indexes.forEach((idx, j) => {
        out[idx] = urls[j];
      });
    })
  );
  return out;
}

export async function putForKey(params: {
  key: string;
  providerId?: string | null;
  body: Buffer;
  contentType: string;
}): Promise<{ etag?: string }> {
  const providers = await listProviders();
  const provider = resolveProviderForKey(providers, params.key, params.providerId ?? null);
  if (!provider) throw new Error("[storage-manager] Khong xac dinh duoc provider cho object de upload. ");
  const adapter = await getAdapter(provider);
  return adapter.putObject({
    key: params.key,
    body: params.body,
    contentType: params.contentType,
  });
}

export interface GroupedDeleteResult {
  deletedKeys: string[];
  errors: string[];
}

export async function deleteObjectsGrouped(keys: string[]): Promise<GroupedDeleteResult> {
  if (keys.length === 0) return { deletedKeys: [], errors: [] };
  const providers = await listProviders();
  const byId = await lookupProviderIdsByKeys(keys);
  const groups = new Map<string, { provider: ResolvedProvider; keys: string[] }>();
  for (const k of keys) {
    const p = resolveProviderForKey(providers, k, byId.get(k) ?? null);
    if (!p) continue;
    const g = groups.get(p.id) ?? { provider: p, keys: [] };
    g.keys.push(k);
    groups.set(p.id, g);
  }
  const deletedKeys: string[] = [];
  const errors: string[] = [];
  await Promise.all(
    [...groups.values()].map(async ({ provider, keys: gk }) => {
      try {
        const adapter = await getAdapter(provider);
        const res = await adapter.deleteObjects(gk);
        deletedKeys.push(...res.deletedKeys);
        errors.push(...res.errors);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown";
        for (const k of gk) errors.push(`${k}: ${msg}`);
      }
    })
  );
  return { deletedKeys, errors };
}

export async function copyBetween(params: {
  srcKey: string;
  srcProviderId?: string | null;
  destKey: string;
  destProviderId?: string | null;
  contentType?: string;
}): Promise<void> {
  const providers = await listProviders();
  const srcProvider =
    (params.srcProviderId ? await getProviderByIdOrCode(params.srcProviderId) : null) ??
    resolveProviderForKey(providers, params.srcKey, params.srcProviderId ?? null);
  const destProvider =
    (params.destProviderId ? await getProviderByIdOrCode(params.destProviderId) : null) ??
    resolveProviderForKey(providers, params.destKey, params.destProviderId ?? null);
  if (!srcProvider || !destProvider) {
    throw new Error("[storage-manager] Khong xac dinh duoc provider nguon/dich de copy.");
  }
  const srcAdapter = await getAdapter(srcProvider);
  if (srcProvider.id === destProvider.id) {
    await srcAdapter.copyObject(params.srcKey, params.destKey, params.contentType);
    return;
  }
  const destAdapter = await getAdapter(destProvider);
  const head = await srcAdapter.headObject(params.srcKey);
  if (!head) {
    throw new StorageProviderError(`Object nguon khong ton tai: ${params.srcKey}`, "NOT_FOUND");
  }
  const stream = await srcAdapter.getObjectStream(params.srcKey);
  if (!stream) {
    throw new StorageProviderError(`Object nguon khong ton tai: ${params.srcKey}`, "NOT_FOUND");
  }
  await destAdapter.putObjectStream({
    key: params.destKey,
    body: stream,
    contentLength: head.contentLength,
    contentType: params.contentType ?? head.contentType ?? "application/octet-stream",
  });
}

// ---------------- Test connection / health ------------------------

export async function testProviderConfig(config: ProviderConnectionConfig): Promise<{
  bucketExists: boolean;
}> {
  const adapter = createAdapter(config);
  const res = await adapter.testConnection();
  if (!res.bucketExists) {
    throw new StorageProviderError(
      `Bucket "${config.bucket}" khong ton tai hoac khong truy cap duoc tai endpoint da cau hinh.`,
      "BUCKET_NOT_FOUND"
    );
  }
  return res;
}

export async function checkProviderHealth(provider: ResolvedProvider): Promise<{
  ok: boolean;
  errorCode?: string;
  checkedAt: string;
}> {
  const checkedAt = new Date().toISOString();
  let ok = false;
  let errorCode: string | undefined;
  try {
    const adapter = await getAdapter(provider);
    const res = await adapter.testConnection();
    ok = res.bucketExists;
    if (!ok) errorCode = "BUCKET_NOT_FOUND";
  } catch (err) {
    errorCode = err instanceof StorageProviderError ? err.code : "UNKNOWN";
  }
  const status = await getDbModeStatus();
  if (status.providersTable && provider.source === "db") {
    await supabase
      .from("storage_providers")
      .update({
        health_status: ok ? "healthy" : "error",
        last_health_check_at: checkedAt,
        updated_at: checkedAt,
      })
      .eq("id", provider.id);
    invalidateRegistryCache();
  }
  return { ok, errorCode, checkedAt };
}

// ---------------- Operation log -----------------------------------

export interface OperationLogInput {
  type: string;
  sourceProviderId?: string | null;
  destProviderId?: string | null;
  status: string;
  totalCount?: number;
  completedCount?: number;
  failedCount?: number;
  totalBytes?: number;
  transferredBytes?: number;
  startedAt?: string | null;
  completedAt?: string | null;
  retryCount?: number;
  errorDetails?: string | null;
  payload?: Record<string, unknown> | null;
  createdBy?: string | null;
}

export async function logOperation(op: OperationLogInput): Promise<string | null> {
  const status = await getDbModeStatus();
  if (!status.providersTable) return null;
  try {
    const { data, error } = await supabase
      .from("storage_operations")
      .insert({
        type: op.type,
        source_provider_id: op.sourceProviderId ?? null,
        dest_provider_id: op.destProviderId ?? null,
        status: op.status,
        total_count: op.totalCount ?? 0,
        completed_count: op.completedCount ?? 0,
        failed_count: op.failedCount ?? 0,
        total_bytes: op.totalBytes ?? 0,
        transferred_bytes: op.transferredBytes ?? 0,
        started_at: op.startedAt ?? null,
        completed_at: op.completedAt ?? null,
        retry_count: op.retryCount ?? 0,
        error_details: op.errorDetails ?? null,
        payload: op.payload ?? null,
        created_by: op.createdBy ?? null,
      })
      .select("id")
      .single();
    if (error) {
      console.warn("[storage-manager] logOperation:", error.message);
      return null;
    }
    return (data as { id: string }).id;
  } catch {
    return null;
  }
}

// ---------------- Sync / reconciliation ---------------------------

export async function syncProviderUsage(
  providerId: string,
  opts: { scanBucket?: boolean; actor?: string | null } = {}
): Promise<{
  providerId: string;
  managedBytes: number;
  managedCount: number;
  bucketBytes: number | null;
  bucketObjectCount: number | null;
  discrepancyBytes: number | null;
  dbMode: boolean;
}> {
  const provider = await getProviderByIdOrCode(providerId);
  if (!provider) throw new ApiError("Không tìm thấy kho lưu trữ.", 404, "not_found");
  const status = await getDbModeStatus();

  const usageMap = await getUsageByProvider(true);
  const u = usageMap.get(provider.id) ?? {
    confirmedBytes: 0,
    confirmedCount: 0,
    freshPendingBytes: 0,
    freshPendingCount: 0,
    deletePendingBytes: 0,
    deletePendingCount: 0,
  };

  let bucketBytes: number | null = null;
  let bucketObjectCount: number | null = null;
  if (opts.scanBucket) {
    const adapter = await getAdapter(provider);
    let token: string | undefined;
    let bytes = 0;
    let count = 0;
    // Quet toan bo bucket theo trang (chi khi admin chay tay — ton request co chu dich)
    for (;;) {
      const page = await adapter.listObjectsPage({ continuationToken: token, maxKeys: 1000 });
      count += page.keys.length;
      bytes += page.sizes.reduce((s, n) => s + n, 0);
      if (!page.truncated || !page.continuationToken) break;
      token = page.continuationToken;
    }
    bucketBytes = bytes;
    bucketObjectCount = count;
  }

  if (status.providersTable && provider.source === "db") {
    const update: Record<string, unknown> = {
      used_bytes: u.confirmedBytes,
      reserved_bytes: u.freshPendingBytes,
      object_count: u.confirmedCount,
      last_sync_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (bucketBytes !== null) {
      update.bucket_bytes = bucketBytes;
      update.bucket_object_count = bucketObjectCount;
    }
    const { error } = await supabase.from("storage_providers").update(update).eq("id", provider.id);
    if (error) throw new ApiError(`Đồng bộ dung lượng thất bại: ${error.message}`, 500);
    invalidateUsageCache();
  } else {
    invalidateUsageCache();
  }

  await logOperation({
    type: "SYNC",
    sourceProviderId: provider.source === "db" ? provider.id : null,
    status: "COMPLETED",
    totalCount: u.confirmedCount,
    completedCount: u.confirmedCount,
    totalBytes: u.confirmedBytes,
    completedAt: new Date().toISOString(),
    payload: { scanBucket: Boolean(opts.scanBucket), bucketBytes, bucketObjectCount },
    createdBy: opts.actor ?? null,
  });

  return {
    providerId: provider.id,
    managedBytes: u.confirmedBytes,
    managedCount: u.confirmedCount,
    bucketBytes,
    bucketObjectCount,
    discrepancyBytes: bucketBytes === null ? null : bucketBytes - u.confirmedBytes,
    dbMode: status.dbMode,
  };
}

export { providerCodeFromKey, stripProviderPrefix };

/** DTO an toan cho client: khong chua credentials tho (accessKeyMasked da che o registry). */
export function toProviderDto(
  p: ResolvedProvider,
  status: ProviderStatus
): Record<string, unknown> {
  const used = p.usedBytes;
  const reserved = p.reservedBytes;
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    providerType: p.providerType,
    bucket: p.bucket,
    endpoint: p.endpoint,
    region: p.region,
    priority: p.priority,
    enabled: p.enabled,
    readOnly: p.readOnly,
    mediaPurpose: p.mediaPurpose,
    status,
    healthStatus: p.healthStatus,
    freeQuotaBytes: p.freeQuotaBytes,
    quotaBytes: p.quotaBytes,
    thresholdBytes: p.thresholdBytes,
    usedBytes: used,
    reservedBytes: reserved,
    availableBytes: Math.max(0, p.thresholdBytes - used - reserved),
    usagePercent: p.quotaBytes > 0 ? (used + reserved) / p.quotaBytes * 100 : 0,
    objectCount: p.objectCount,
    bucketBytes: p.bucketBytes,
    bucketObjectCount: p.bucketObjectCount,
    lastHealthCheckAt: p.lastHealthCheckAt,
    lastSyncAt: p.lastSyncAt,
    credentialSource: p.credentialSource,
    accessKeyMasked: p.accessKeyMasked,
    hasCredentials: p.hasCredentials,
    envManaged: p.credentialSource === "env",
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export async function getOverviewDto() {
  const overview = await getStorageOverview();
  return {
    providers: overview.providers.map((r) => toProviderDto(r.provider, r.status)),
    strategy: overview.strategy,
    dbMode: overview.dbMode,
    summary: overview.summary,
  };
}
