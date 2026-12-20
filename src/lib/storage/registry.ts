// =============================================================
// Multi-Storage — StorageProviderRegistry
//
// Nguon cau hinh provider theo 2 che do:
//  - DB mode: bang storage_providers (migration 0003) + cot
//    storage_objects.storage_provider_id. Provider them tu Admin
//    UI nam o day, credentials da ma hoa (credential_source='db')
//    hoac tham chieu env (credential_source='env' — R2/B2 seed tu .env).
//  - Env fallback: truoc khi chay migration, provider duoc tong
//    hop tu bien moi truong (R2_* luon co; B2_* khi da cau hinh).
//    Attribution cho object khong co provider_id dung prefix
//    `p-<code>/` cua object key (chi ap dung khi upload vao kho
//    khong phai mac dinh) — song sot qua restart/multi-instance.
//
// Probe kieu mangaSupportsSourceUrl (pattern san co trong codebase):
// cache ket qua kiem tra bang/cot, deploy duoc theo bat ky thu tu
// nao so voi luc chay migration SQL.
// =============================================================

import { supabase } from "@/lib/supabase";
import { getEnv } from "@/lib/env";
import { chunkedSelectIn } from "@/lib/postgrest-chunk";
import { decryptSecret, maskSecret, parseEncryptionKey } from "./crypto";
import { createAdapter } from "./s3-adapter";
import {
  gbDecimalToBytes,
  type ProviderHealth,
  type ProviderType,
  type StorageProviderAdapter,
  type StorageStrategy,
} from "./types";
import { STORAGE_STRATEGIES } from "./types";

export const R2_CODE = "cloudflare-r2";
export const B2_CODE = "backblaze-b2";
export const PROVIDER_KEY_PREFIX = "p-";

export type CredentialSource = "env" | "db";

export interface ResolvedProvider {
  /** UUID khi o DB mode; bang code khi o env mode. */
  id: string;
  code: string;
  name: string;
  providerType: ProviderType;
  bucket: string;
  endpoint: string;
  region: string;
  priority: number;
  enabled: boolean;
  readOnly: boolean;
  mediaPurpose: string;
  freeQuotaBytes: number;
  quotaBytes: number;
  thresholdBytes: number;
  usedBytes: number;
  reservedBytes: number;
  bucketBytes: number | null;
  bucketObjectCount: number | null;
  objectCount: number;
  healthStatus: ProviderHealth;
  lastHealthCheckAt: string | null;
  lastSyncAt: string | null;
  credentialSource: CredentialSource;
  /** Chi de hien thi masked o UI — khong chua du thong tin de dung. */
  accessKeyMasked: string | null;
  hasCredentials: boolean;
  source: "db" | "env";
  createdAt: string;
  updatedAt: string;
}

export interface DbModeStatus {
  /** Bang storage_providers ton tai (migration 0003 da chay). */
  providersTable: boolean;
  /** Cot storage_objects.storage_provider_id ton tai. */
  providerIdColumn: boolean;
  /** DB mode day du = ca hai dieu kien tren. */
  dbMode: boolean;
}

// ---------------- Probe DB (cache 60s) --------------------------

let probeCache: { at: number; value: DbModeStatus } | null = null;
const PROBE_TTL_MS = 60_000;

export async function getDbModeStatus(force = false): Promise<DbModeStatus> {
  if (!force && probeCache && Date.now() - probeCache.at < PROBE_TTL_MS) {
    return probeCache.value;
  }
  let providersTable = false;
  let providerIdColumn = false;
  try {
    const t = await supabase.from("storage_providers").select("id").limit(1);
    providersTable = !t.error;
  } catch {
    providersTable = false;
  }
  try {
    const c = await supabase.from("storage_objects").select("storage_provider_id").limit(1);
    providerIdColumn = !c.error;
  } catch {
    providerIdColumn = false;
  }
  const value: DbModeStatus = {
    providersTable,
    providerIdColumn,
    dbMode: providersTable && providerIdColumn,
  };
  probeCache = { at: Date.now(), value };
  return value;
}

/** Probe cot video tren storage_objects (migration 0005) — cache 60s. */
let videoColsCache: { at: number; value: boolean } | null = null;
export async function getVideoColumnsStatus(force = false): Promise<boolean> {
  if (!force && videoColsCache && Date.now() - videoColsCache.at < 60_000) return videoColsCache.value;
  let ok = false;
  try {
    const c = await supabase.from("storage_objects").select("video_series_id").limit(1);
    ok = !c.error;
  } catch {
    ok = false;
  }
  videoColsCache = { at: Date.now(), value: ok };
  return ok;
}

// ---------------- Env provider defs -----------------------------

interface EnvProviderDef {
  code: string;
  name: string;
  providerType: ProviderType;
  bucket: string;
  endpoint: string;
  region: string;
  priority: number;
  freeQuotaBytes: number;
  quotaBytes: number;
  thresholdBytes: number;
  mediaPurpose?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export function envProviderDefs(): EnvProviderDef[] {
  const env = getEnv();
  const defs: EnvProviderDef[] = [];
  if (env.r2.accessKeyId && env.r2.secretAccessKey && env.r2.endpoint) {
    defs.push({
      code: R2_CODE,
      name: "Cloudflare R2 — manga-storage",
      providerType: "cloudflare-r2",
      bucket: env.r2.bucket ?? "manga-storage",
      endpoint: env.r2.endpoint,
      region: "auto",
      priority: 1,
      mediaPurpose: "manga",
      freeQuotaBytes: gbDecimalToBytes(env.r2.freeQuotaGb),
      quotaBytes: gbDecimalToBytes(env.r2.freeQuotaGb),
      thresholdBytes: gbDecimalToBytes(env.r2.maxStorageGb),
      accessKeyId: env.r2.accessKeyId,
      secretAccessKey: env.r2.secretAccessKey,
    });
  }
  if (env.b2.bucket && env.b2.accessKeyId && env.b2.secretAccessKey) {
    defs.push({
      code: B2_CODE,
      name: "Backblaze B2 — mangareader-storage-02",
      providerType: "backblaze-b2",
      bucket: env.b2.bucket,
      endpoint: env.b2.endpoint ?? "https://s3.us-east-005.backblazeb2.com",
      region: env.b2.region ?? "us-east-005",
      priority: 2,
      mediaPurpose: "mixed",
      freeQuotaBytes: gbDecimalToBytes(env.b2.freeQuotaGb),
      quotaBytes: gbDecimalToBytes(env.b2.freeQuotaGb),
      thresholdBytes: gbDecimalToBytes(env.b2.maxStorageGb),
      accessKeyId: env.b2.accessKeyId,
      secretAccessKey: env.b2.secretAccessKey,
    });
  }
  return defs;
}

function envDefToResolved(def: EnvProviderDef): ResolvedProvider {
  return {
    id: def.code,
    code: def.code,
    name: def.name,
    providerType: def.providerType,
    bucket: def.bucket,
    endpoint: def.endpoint,
    region: def.region,
    priority: def.priority,
    enabled: true,
    readOnly: false,
    mediaPurpose: def.mediaPurpose ?? "mixed",
    freeQuotaBytes: def.freeQuotaBytes,
    quotaBytes: def.quotaBytes,
    thresholdBytes: def.thresholdBytes,
    usedBytes: 0,
    reservedBytes: 0,
    bucketBytes: null,
    bucketObjectCount: null,
    objectCount: 0,
    healthStatus: "unknown",
    lastHealthCheckAt: null,
    lastSyncAt: null,
    credentialSource: "env",
    accessKeyMasked: maskSecret(def.accessKeyId ?? null),
    hasCredentials: Boolean(def.accessKeyId && def.secretAccessKey),
    source: "env",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

// ---------------- DB rows ---------------------------------------

interface ProviderRow {
  id: string;
  code: string;
  name: string;
  provider_type: string;
  bucket_name: string;
  endpoint: string;
  region: string | null;
  credential_source: string;
  encrypted_access_key_id: string | null;
  encrypted_secret_access_key: string | null;
  free_quota_bytes: number | string;
  quota_bytes: number | string;
  threshold_bytes: number | string;
  used_bytes: number | string;
  reserved_bytes: number | string;
  bucket_bytes: number | string | null;
  bucket_object_count: number | null;
  object_count: number;
  priority: number;
  enabled: boolean;
  read_only: boolean;
  media_purpose?: string | null;
  health_status: string;
  last_health_check_at: string | null;
  last_sync_at: string | null;
  created_at: string;
  updated_at: string;
}

function rowToResolved(r: ProviderRow): ResolvedProvider {
  const num = (v: number | string | null | undefined) => Number(v ?? 0) || 0;
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    providerType: r.provider_type as ProviderType,
    bucket: r.bucket_name,
    endpoint: r.endpoint,
    region: r.region ?? "",
    priority: r.priority,
    enabled: r.enabled,
    readOnly: r.read_only,
    mediaPurpose: r.media_purpose ?? "mixed",
    freeQuotaBytes: num(r.free_quota_bytes),
    quotaBytes: num(r.quota_bytes),
    thresholdBytes: num(r.threshold_bytes),
    usedBytes: num(r.used_bytes),
    reservedBytes: num(r.reserved_bytes),
    bucketBytes: r.bucket_bytes === null || r.bucket_bytes === undefined ? null : num(r.bucket_bytes),
    bucketObjectCount: r.bucket_object_count ?? null,
    objectCount: r.object_count ?? 0,
    healthStatus:
      r.health_status === "healthy" || r.health_status === "error"
        ? r.health_status
        : "unknown",
    lastHealthCheckAt: r.last_health_check_at,
    lastSyncAt: r.last_sync_at,
    credentialSource: r.credential_source === "db" ? "db" : "env",
    // Masked tu encrypted access key: giai ma chi de lay 4 ky tu cuoi hien thi.
    // Neu khong co khoa giai ma duoc -> chi bao "da cau hinh" (khong lo gi them).
    accessKeyMasked: r.encrypted_access_key_id ? "••••" : maskSecret(envProviderDefs().find((d) => d.code === r.code)?.accessKeyId ?? null),
    hasCredentials: Boolean(r.encrypted_access_key_id && r.encrypted_secret_access_key) ||
      envProviderDefs().some((d) => d.code === r.code),
    source: "db",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

let providersCache: { at: number; value: ResolvedProvider[] } | null = null;
const PROVIDERS_TTL_MS = 15_000;

export function invalidateRegistryCache(): void {
  providersCache = null;
  probeCache = null;
  providerIdByKeyCache.clear();
}

/** Seed cac provider tu env vao DB (idempotent theo `code`) khi bang da ton tai. */
export async function ensureEnvProvidersSeeded(): Promise<void> {
  const status = await getDbModeStatus();
  if (!status.providersTable) return;
  const defs = envProviderDefs();
  if (defs.length === 0) return;
  const { data: existing, error } = await supabase
    .from("storage_providers")
    .select("code")
    .in("code", defs.map((d) => d.code));
  if (error) return; // bang dang doi index cache... lan sau se thu lai
  const known = new Set((existing ?? []).map((r: { code: string }) => r.code));
  const toInsert = defs.filter((d) => !known.has(d.code));
  if (toInsert.length === 0) return;
  const { error: insErr } = await supabase.from("storage_providers").insert(
    toInsert.map((d) => ({
      code: d.code,
      name: d.name,
      provider_type: d.providerType,
      bucket_name: d.bucket,
      endpoint: d.endpoint,
      region: d.region,
      credential_source: "env",
      encrypted_access_key_id: null,
      encrypted_secret_access_key: null,
      free_quota_bytes: d.freeQuotaBytes,
      quota_bytes: d.quotaBytes,
      threshold_bytes: d.thresholdBytes,
      priority: d.priority,
      enabled: true,
      read_only: false,
      media_purpose: d.mediaPurpose ?? "mixed",
    }))
  );
  if (insErr) {
    // Race voi request khac cung seed -> unique violation: bo qua, khong fail.
    console.warn("[storage-registry] seed env providers:", insErr.message);
    return;
  }
  invalidateRegistryCache();
}

/** Danh sach provider (da sap theo priority). DB mode khi bang+coc ton tai, nguoc lai env. */
export async function listProviders(opts: { fresh?: boolean } = {}): Promise<ResolvedProvider[]> {
  const status = await getDbModeStatus();
  if (status.providersTable) {
    await ensureEnvProvidersSeeded();
  }
  if (!opts.fresh && providersCache && Date.now() - providersCache.at < PROVIDERS_TTL_MS) {
    return providersCache.value;
  }
  let resolved: ResolvedProvider[];
  if (status.providersTable) {
    const { data, error } = await supabase
      .from("storage_providers")
      .select("*")
      .order("priority", { ascending: true })
      .order("code", { ascending: true });
    if (error) {
      // Bang vua bi xoa/giua chừng? Fallback env thay vi lam hong app.
      console.warn("[storage-registry] doc storage_providers loi, fallback env:", error.message);
      resolved = envProviderDefs().map(envDefToResolved);
    } else {
      resolved = ((data ?? []) as ProviderRow[]).map(rowToResolved);
      if (resolved.length === 0) {
        resolved = envProviderDefs().map(envDefToResolved);
      }
    }
  } else {
    resolved = envProviderDefs().map(envDefToResolved);
  }
  providersCache = { at: Date.now(), value: resolved };
  return resolved;
}

export async function getProviderByIdOrCode(idOrCode: string): Promise<ResolvedProvider | null> {
  const list = await listProviders();
  return list.find((p) => p.id === idOrCode || p.code === idOrCode) ?? null;
}

/** Provider mac dinh de doc (uu tien thap nhat; ke ca disabled thi van doc duoc neu la kho duy nhat). */
export function defaultProvider(providers: ResolvedProvider[]): ResolvedProvider | null {
  if (providers.length === 0) return null;
  const sorted = [...providers].sort((a, b) => a.priority - b.priority);
  return sorted.find((p) => p.enabled) ?? sorted[0];
}

// ---------------- Object key <-> provider -----------------------

export function providerPrefixFor(code: string): string {
  return `${PROVIDER_KEY_PREFIX}${code}/`;
}

export function stripProviderPrefix(key: string): string {
  const m = key.match(/^p-([a-z0-9][a-z0-9-]*)\//i);
  return m ? key.slice(m[0].length) : key;
}

export function providerCodeFromKey(key: string): string | null {
  const m = key.match(/^p-([a-z0-9][a-z0-9-]*)\//i);
  return m ? m[1].toLowerCase() : null;
}

/** Gan prefix (chi dung o env fallback mode cho kho khong mac dinh). */
export function withProviderPrefix(code: string, key: string): string {
  return `${providerPrefixFor(code)}${stripProviderPrefix(key)}`;
}

/**
 * Xac dinh provider chua object: uu tien providerId luu trong DB,
 * tiep theo prefix cua key, cuoi cung la provider mac dinh
 * (toan bo anh cu truoc multi-storage deu o R2 mac dinh — tuong thich nguoc).
 */
export function resolveProviderForKey(
  providers: ResolvedProvider[],
  key: string,
  providerId?: string | null
): ResolvedProvider | null {
  if (providerId) {
    const byId = providers.find((p) => p.id === providerId);
    if (byId) return byId;
  }
  const code = providerCodeFromKey(key);
  if (code) {
    const byCode = providers.find((p) => p.code === code);
    if (byCode) return byCode;
  }
  return defaultProvider(providers);
}

// Cache key -> provider_id 5 phut: moi anh/trang presign deu can lookup nay,
// giam 1 query DB/request. Xoa khi registry thay doi (invalidateRegistryCache).
const providerIdByKeyCache = new Map<string, { id: string; at: number }>();
const PROVIDER_KEY_TTL_MS = 5 * 60 * 1000;
const PROVIDER_KEY_CACHE_MAX = 5000;

/**
 * Lookup hang loat provider_id theo object_key tu storage_objects
 * (chi khi cot ton tai). chunkedSelectIn xu ly gioi han URL cua PostgREST.
 */
export async function lookupProviderIdsByKeys(
  keys: string[]
): Promise<Map<string, string>> {
  const status = await getDbModeStatus();
  const map = new Map<string, string>();
  if (!status.providerIdColumn || keys.length === 0) return map;

  const now = Date.now();
  const missing: string[] = [];
  for (const k of keys) {
    const hit = providerIdByKeyCache.get(k);
    if (hit && now - hit.at < PROVIDER_KEY_TTL_MS) map.set(k, hit.id);
    else missing.push(k);
  }
  if (missing.length === 0) return map;

  const rows = await chunkedSelectIn<{ object_key: string; storage_provider_id: string | null }>(
    "storage_objects",
    "object_key",
    missing,
    "object_key, storage_provider_id",
    "tra provider cua objects"
  );
  if (providerIdByKeyCache.size >= PROVIDER_KEY_CACHE_MAX) providerIdByKeyCache.clear();
  for (const r of rows) {
    if (r.storage_provider_id) {
      map.set(r.object_key, r.storage_provider_id);
      providerIdByKeyCache.set(r.object_key, { id: r.storage_provider_id, at: now });
    }
  }
  return map;
}

export async function resolveProvidersForKeys(
  keys: string[]
): Promise<Map<string, ResolvedProvider>> {
  const providers = await listProviders();
  const byId = await lookupProviderIdsByKeys(keys);
  const out = new Map<string, ResolvedProvider>();
  for (const k of keys) {
    const p = resolveProviderForKey(providers, k, byId.get(k) ?? null);
    if (p) out.set(k, p);
  }
  return out;
}

// ---------------- Credentials & adapter --------------------------

function credsFromEnv(code: string, providerType: string): { accessKeyId: string; secretAccessKey: string } {
  const env = getEnv();
  const def = envProviderDefs().find((d) => d.code === code);
  if (def?.accessKeyId && def.secretAccessKey) {
    return { accessKeyId: def.accessKeyId, secretAccessKey: def.secretAccessKey };
  }
  if (providerType === "cloudflare-r2" && env.r2.accessKeyId && env.r2.secretAccessKey) {
    return { accessKeyId: env.r2.accessKeyId, secretAccessKey: env.r2.secretAccessKey };
  }
  if (providerType === "backblaze-b2" && env.b2.accessKeyId && env.b2.secretAccessKey) {
    return { accessKeyId: env.b2.accessKeyId, secretAccessKey: env.b2.secretAccessKey };
  }
  throw new Error(
    `[storage-registry] Provider ${code} (env) thieu credentials R2_* / B2_* trong .env.`
  );
}

/**
 * Lay credentials that tu DB row (giai ma neu can). Dung noi bo trong manager/API.
 * FIX: tra truc tiep DB theo id/code thay vi qua danh sach provider da cache —
 * neu khong, provider vua tao/sua se "khong tim thay" trong cache 15s.
 */
export async function resolveCredentialsFromRow(providerId: string): Promise<{
  accessKeyId: string;
  secretAccessKey: string;
}> {
  const status = await getDbModeStatus();
  if (status.providersTable) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(providerId);
    const cols =
      "code, provider_type, credential_source, encrypted_access_key_id, encrypted_secret_access_key";
    const { data, error } = isUuid
      ? await supabase.from("storage_providers").select(cols).eq("id", providerId).maybeSingle()
      : await supabase.from("storage_providers").select(cols).eq("code", providerId).maybeSingle();
    if (!error && data) {
      const row = data as unknown as {
        code: string;
        provider_type: string;
        credential_source: string;
        encrypted_access_key_id: string | null;
        encrypted_secret_access_key: string | null;
      };
      if (row.credential_source === "env") {
        return credsFromEnv(row.code, row.provider_type);
      }
      if (!row.encrypted_access_key_id || !row.encrypted_secret_access_key) {
        throw new Error(
          `[storage-registry] Provider ${row.code} chua co credentials da ma hoa trong DB.`
        );
      }
      const key = getEnv().storage.encryptionKey;
      if (!parseEncryptionKey(key)) {
        throw new Error(
          "[storage-registry] STORAGE_ENCRYPTION_KEY chua hop le — khong giai ma duoc credentials. " +
            "Dat 32 byte hex/base64 vao .env (openssl rand -hex 32)."
        );
      }
      return {
        accessKeyId: decryptSecret(row.encrypted_access_key_id, key),
        secretAccessKey: decryptSecret(row.encrypted_secret_access_key, key),
      };
    }
    // Khong thay trong DB (env-mode provider co id=code) -> roi xuong duoi
  }

  const provider = await getProviderByIdOrCode(providerId);
  if (!provider) throw new Error(`[storage-registry] Khong tim thay provider: ${providerId}`);
  if (provider.credentialSource === "env") {
    return credsFromEnv(provider.code, provider.providerType);
  }
  throw new Error(
    `[storage-registry] Provider ${provider.code} chua co credentials da ma hoa trong DB.`
  );
}

const adapterCache = new Map<string, StorageProviderAdapter>();

export async function getAdapter(provider: ResolvedProvider): Promise<StorageProviderAdapter> {
  const cacheKey = `${provider.id}|${provider.updatedAt}|${provider.endpoint}|${provider.bucket}`;
  const cached = adapterCache.get(cacheKey);
  if (cached) return cached;
  const credentials = await resolveCredentialsFromRow(provider.id);
  const adapter = createAdapter({
    providerType: provider.providerType,
    bucket: provider.bucket,
    endpoint: provider.endpoint,
    region: provider.region,
    credentials,
  });
  adapterCache.set(cacheKey, adapter);
  return adapter;
}

export function invalidateAdapterCache(providerId?: string): void {
  if (!providerId) {
    adapterCache.clear();
    return;
  }
  for (const k of [...adapterCache.keys()]) {
    if (k.startsWith(`${providerId}|`)) adapterCache.delete(k);
  }
}

/** Adapter tam thoi tu cau hinh tho (test-connection truoc khi luu). */
export function createEphemeralAdapter(config: {
  providerType: ProviderType;
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}): StorageProviderAdapter {
  return createAdapter({
    providerType: config.providerType,
    bucket: config.bucket,
    endpoint: config.endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

// ---------------- Strategy (app_config hoac env) -----------------

let strategyCache: { at: number; value: StorageStrategy } | null = null;

function normalizeStrategy(v: string | undefined | null): StorageStrategy {
  const s = (v ?? "").trim().toLowerCase();
  return (STORAGE_STRATEGIES as string[]).includes(s) ? (s as StorageStrategy) : "priority-fill";
}

export async function getStrategy(): Promise<StorageStrategy> {
  if (strategyCache && Date.now() - strategyCache.at < 60_000) {
    return strategyCache.value;
  }
  let value = normalizeStrategy(getEnv().storage.strategy);
  try {
    const { data } = await supabase
      .from("app_config")
      .select("value")
      .eq("key", "storage_strategy")
      .maybeSingle();
    if (data?.value) value = normalizeStrategy(String(data.value));
  } catch {
    /* app_config chua san sang -> dung env */
  }
  strategyCache = { at: Date.now(), value };
  return value;
}

export async function setStrategy(strategy: StorageStrategy): Promise<void> {
  const normalized = normalizeStrategy(strategy);
  const { error } = await supabase
    .from("app_config")
    .upsert({ key: "storage_strategy", value: normalized, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) {
    throw new Error(`Luu strategy that bai: ${error.message}`);
  }
  strategyCache = { at: Date.now(), value: normalized };
}

export { maskSecret };
