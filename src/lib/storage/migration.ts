// =============================================================
// Multi-Storage — StorageMigrationService
//
// Di chuyen objects giua cac kho theo batch (serverless-friendly):
//  1. Tao job (PLANNED) voi snapshot danh sach object + dry-run plan.
//  2. POST run xu ly tung batch (mac dinh 25) roi dung — client poll
//     tien do roi goi tiep (resume). PAUSED/CANCELLED dung o ranh gioi batch.
//  3. Moi object: copy -> verify size (+etag neu co) o dich ->
//     cap nhat DB (provider_id o DB mode; key prefix o env mode) ->
//     chi xoa nguon khi job yeu cau deleteSource va da verify xong.
//
// Env mode (chua chay migration 0003): provider_id khong ton tai nen
// object dich nhan key `p-<destCode>/...` va pages/mangas/storage_objects
// duoc doi key tuong ung. Thu tu doi pointer duoc thiet ke de crash
// giua chung van doc duoc qua prefix fallback.
// =============================================================

import { supabase } from "@/lib/supabase";
import { ApiError } from "@/lib/api";
import { fetchAllRows } from "@/lib/postgrest-chunk";
import {
  getDbModeStatus,
  getProviderByIdOrCode,
  listProviders,
  providerCodeFromKey,
  stripProviderPrefix,
  withProviderPrefix,
  type ResolvedProvider,
} from "./registry";
import {
  adjustUsedByKey,
  copyBetween,
  headForKey,
  invalidateUsageCache,
  logOperation,
  deleteObjectsGrouped,
} from "./manager";

export interface MigrationCandidate {
  key: string;
  size: number;
  mimeType: string | null;
  kind: string;
}

export interface MigrationOperation {
  id: string;
  type: "MIGRATE";
  status: string;
  sourceProviderId: string | null;
  destProviderId: string | null;
  /** Ma provider (dung o env mode khi id la code hoac chua co UUID). */
  sourceCode?: string;
  destCode?: string;
  totalCount: number;
  completedCount: number;
  failedCount: number;
  totalBytes: number;
  transferredBytes: number;
  deleteSource: boolean;
  cursor: number;
  errors: string[];
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  candidates: MigrationCandidate[];
  /** Chay khoi memory (env mode, chua co bang storage_operations). */
  inMemory: boolean;
}

// Nguon su that khi chua co bang operations (env fallback mode)
const memoryOps = new Map<string, MigrationOperation>();

export function migrationToDto(op: MigrationOperation) {
  return {
    id: op.id,
    status: op.status,
    sourceProviderId: op.sourceProviderId,
    destProviderId: op.destProviderId,
    totalCount: op.totalCount,
    completedCount: op.completedCount,
    failedCount: op.failedCount,
    totalBytes: op.totalBytes,
    transferredBytes: op.transferredBytes,
    deleteSource: op.deleteSource,
    cursor: op.cursor,
    errors: op.errors,
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
    startedAt: op.startedAt,
    completedAt: op.completedAt,
    inMemory: op.inMemory,
  };
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `mig-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function attributeCandidateProvider(
  providers: ResolvedProvider[],
  row: { object_key: string; storage_provider_id?: string | null }
): Promise<ResolvedProvider | null> {
  if (row.storage_provider_id) {
    return providers.find((p) => p.id === row.storage_provider_id) ?? null;
  }
  const code = providerCodeFromKey(row.object_key);
  if (code) return providers.find((p) => p.code === code) ?? null;
  // Legacy: khong prefix, khong provider_id -> provider mac dinh (R2)
  return [...providers].sort((a, b) => a.priority - b.priority)[0] ?? null;
}

export async function planMigration(opts: {
  sourceProviderId: string;
  destProviderId: string;
  mangaId?: string;
  objectKeys?: string[];
}): Promise<{
  source: ResolvedProvider;
  dest: ResolvedProvider;
  candidates: MigrationCandidate[];
  totalBytes: number;
  alreadyAtDest: number;
}> {
  const source = await getProviderByIdOrCode(opts.sourceProviderId);
  const dest = await getProviderByIdOrCode(opts.destProviderId);
  if (!source) throw new ApiError("Không tìm thấy kho nguồn.", 404, "source_not_found");
  if (!dest) throw new ApiError("Không tìm thấy kho đích.", 404, "dest_not_found");
  if (source.id === dest.id) {
    throw new ApiError("Kho nguồn và kho đích phải khác nhau.", 400, "same_provider");
  }
  if (!dest.enabled || dest.readOnly) {
    throw new ApiError("Kho đích đang tắt hoặc chỉ-đọc — không thể di chuyển dữ liệu tới đó.", 409, "dest_not_writable");
  }

  const status = await getDbModeStatus();
  const cols = status.providerIdColumn
    ? "object_key, file_size, mime_type, kind, storage_provider_id"
    : "object_key, file_size, mime_type, kind";

  // Dung luong dich con trong: used + reserved + tong bytes can chuyen <= threshold
  const providers = await listProviders();
  const rows = await fetchAllRows<any>(
    (from, to) => {
      let q = supabase
        .from("storage_objects")
        .select(cols)
        .eq("status", "CONFIRMED")
        .order("object_key", { ascending: true });
      if (opts.mangaId) q = q.eq("manga_id", opts.mangaId);
      if (opts.objectKeys && opts.objectKeys.length > 0) q = q.in("object_key", opts.objectKeys);
      return q.range(from, to);
    },
    "đọc danh sách object để di chuyển"
  );

  const candidates: MigrationCandidate[] = [];
  let alreadyAtDest = 0;
  let totalBytes = 0;
  for (const r of rows) {
    const attributed = await attributeCandidateProvider(providers, r);
    if (!attributed) continue;
    if (attributed.id === dest.id) {
      alreadyAtDest += 1;
      continue;
    }
    if (attributed.id !== source.id) continue;
    const size = Number(r.file_size ?? 0) || 0;
    candidates.push({
      key: r.object_key,
      size,
      mimeType: r.mime_type ?? null,
      kind: r.kind ?? "PAGE",
    });
    totalBytes += size;
  }

  if (dest.usedBytes + dest.reservedBytes + totalBytes > dest.thresholdBytes) {
    throw new ApiError(
      "Kho đích không đủ dung lượng trống (tính cả phần đã dùng + đang giữ chỗ) cho toàn bộ lần di chuyển này. " +
        "Hãy thu hẹp phạm vi (theo truyện/object cụ thể) hoặc thêm kho.",
      413,
      "dest_too_small"
    );
  }

  return { source, dest, candidates, totalBytes, alreadyAtDest };
}

export async function createMigration(opts: {
  sourceProviderId: string;
  destProviderId: string;
  mangaId?: string;
  objectKeys?: string[];
  deleteSource?: boolean;
  dryRun?: boolean;
  actor?: string | null;
}): Promise<MigrationOperation> {
  const plan = await planMigration(opts);
  const now = new Date().toISOString();
  const status = await getDbModeStatus();

  const op: MigrationOperation = {
    id: newId(),
    type: "MIGRATE",
    status: opts.dryRun ? "PLANNED" : "PLANNED",
    sourceProviderId: plan.source.source === "db" ? plan.source.id : null,
    destProviderId: plan.dest.source === "db" ? plan.dest.id : null,
    sourceCode: plan.source.code,
    destCode: plan.dest.code,
    totalCount: plan.candidates.length,
    completedCount: 0,
    failedCount: 0,
    totalBytes: plan.totalBytes,
    transferredBytes: 0,
    deleteSource: Boolean(opts.deleteSource),
    cursor: 0,
    errors: [],
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    completedAt: null,
    candidates: plan.candidates,
    inMemory: !status.providersTable,
  };

  if (status.providersTable && plan.source.source === "db" && plan.dest.source === "db") {
    const { data, error } = await supabase
      .from("storage_operations")
      .insert({
        type: "MIGRATE",
        source_provider_id: plan.source.id,
        dest_provider_id: plan.dest.id,
        status: "PLANNED",
        total_count: op.totalCount,
        total_bytes: op.totalBytes,
        payload: {
          candidates: op.candidates,
          cursor: 0,
          deleteSource: op.deleteSource,
          mangaId: opts.mangaId ?? null,
          sourceCode: op.sourceCode,
          destCode: op.destCode,
        },
        created_by: opts.actor ?? null,
      })
      .select("id, created_at")
      .single();
    if (error) throw new ApiError(`Tạo job di chuyển thất bại: ${error.message}`, 500);
    op.id = (data as { id: string }).id;
    op.createdAt = (data as { created_at: string }).created_at;
    op.inMemory = false;
  } else {
    memoryOps.set(op.id, op);
    await logOperation({
      type: "MIGRATE_PLAN",
      status: "PLANNED",
      totalCount: op.totalCount,
      totalBytes: op.totalBytes,
      createdBy: opts.actor ?? null,
      payload: { sourceCode: plan.source.code, destCode: plan.dest.code, inMemory: true },
    });
  }
  return op;
}

async function loadOperation(id: string): Promise<MigrationOperation> {
  const mem = memoryOps.get(id);
  if (mem) return mem;
  const { data, error } = await supabase
    .from("storage_operations")
    .select("*")
    .eq("id", id)
    .eq("type", "MIGRATE")
    .maybeSingle();
  if (error) throw new ApiError(`Đọc job di chuyển thất bại: ${error.message}`, 500);
  if (!data) throw new ApiError("Không tìm thấy job di chuyển.", 404, "not_found");
  const payload = (data.payload ?? {}) as {
    candidates?: MigrationCandidate[];
    cursor?: number;
    deleteSource?: boolean;
    sourceCode?: string;
    destCode?: string;
  };
  const errorsRaw = data.error_details ? safeParseErrors(data.error_details) : [];
  return {
    id: data.id,
    type: "MIGRATE",
    status: data.status,
    sourceProviderId: data.source_provider_id,
    destProviderId: data.dest_provider_id,
    sourceCode: payload.sourceCode,
    destCode: payload.destCode,
    totalCount: Number(data.total_count ?? 0),
    completedCount: Number(data.completed_count ?? 0),
    failedCount: Number(data.failed_count ?? 0),
    totalBytes: Number(data.total_bytes ?? 0),
    transferredBytes: Number(data.transferred_bytes ?? 0),
    deleteSource: Boolean(payload.deleteSource),
    cursor: Number(payload.cursor ?? 0),
    errors: errorsRaw,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    startedAt: data.started_at ?? null,
    completedAt: data.completed_at ?? null,
    candidates: payload.candidates ?? [],
    inMemory: false,
  };
}

function safeParseErrors(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String).slice(0, 200);
  if (typeof v === "string" && v) {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) return parsed.map(String).slice(0, 200);
      return [v];
    } catch {
      return [v];
    }
  }
  return [];
}

async function saveOperation(op: MigrationOperation): Promise<void> {
  op.updatedAt = new Date().toISOString();
  if (op.inMemory) {
    memoryOps.set(op.id, op);
    return;
  }
  const { error } = await supabase
    .from("storage_operations")
    .update({
      status: op.status,
      completed_count: op.completedCount,
      failed_count: op.failedCount,
      transferred_bytes: op.transferredBytes,
      error_details: JSON.stringify(op.errors.slice(0, 200)),
      payload: {
        candidates: op.candidates,
        cursor: op.cursor,
        deleteSource: op.deleteSource,
        sourceCode: op.sourceCode,
        destCode: op.destCode,
      },
      started_at: op.startedAt,
      completed_at: op.completedAt,
      updated_at: op.updatedAt,
    })
    .eq("id", op.id);
  if (error) throw new ApiError(`Lưu tiến độ job thất bại: ${error.message}`, 500);
}

export async function listMigrations(limit = 20): Promise<MigrationOperation[]> {
  const status = await getDbModeStatus();
  const out: MigrationOperation[] = [];
  if (status.providersTable) {
    const { data } = await supabase
      .from("storage_operations")
      .select("*")
      .eq("type", "MIGRATE")
      .order("created_at", { ascending: false })
      .limit(limit);
    for (const row of data ?? []) {
      try {
        out.push(await loadOperation(row.id));
      } catch {
        /* bo qua job hong */
      }
    }
  }
  for (const op of memoryOps.values()) out.push(op);
  out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return out.slice(0, limit);
}

export async function getMigration(id: string): Promise<MigrationOperation> {
  return loadOperation(id);
}

export async function setMigrationStatus(
  id: string,
  status: "PAUSED" | "CANCELLED" | "PLANNED"
): Promise<MigrationOperation> {
  const op = await loadOperation(id);
  if (op.status === "COMPLETED" || op.status === "COMPLETED_WITH_ERRORS") {
    throw new ApiError("Job đã hoàn thành — không thể đổi trạng thái.", 409, "already_done");
  }
  if (status === "PLANNED" && op.status !== "PAUSED") {
    throw new ApiError("Chỉ có thể Resume job đang PAUSED.", 409, "not_paused");
  }
  op.status = status;
  if (status === "CANCELLED") op.completedAt = new Date().toISOString();
  await saveOperation(op);
  return op;
}

function destKeyFor(op: MigrationOperation, key: string, dbMode: boolean, destCode: string): string {
  if (dbMode) return key;
  return withProviderPrefix(destCode, key);
}

export async function runMigrationBatch(
  id: string,
  opts: { batchSize?: number } = {}
): Promise<MigrationOperation> {
  const op = await loadOperation(id);
  if (op.status === "CANCELLED" || op.status === "COMPLETED" || op.status === "COMPLETED_WITH_ERRORS") {
    return op;
  }
  if (op.status === "PAUSED") {
    throw new ApiError("Job đang PAUSED — hãy Resume trước khi chạy tiếp.", 409, "paused");
  }
  const batchSize = Math.min(200, Math.max(1, opts.batchSize ?? 25));
  const status = await getDbModeStatus();

  const destProvider =
    (op.destProviderId ? await getProviderByIdOrCode(op.destProviderId) : null) ??
    (op.destCode ? await getProviderByIdOrCode(op.destCode) : null);
  const sourceProvider =
    (op.sourceProviderId ? await getProviderByIdOrCode(op.sourceProviderId) : null) ??
    (op.sourceCode ? await getProviderByIdOrCode(op.sourceCode) : null);
  if (!destProvider) throw new ApiError("Không xác định được kho đích.", 500, "missing_dest");

  op.status = "RUNNING";
  op.startedAt = op.startedAt ?? new Date().toISOString();
  await saveOperation(op);

  const end = Math.min(op.candidates.length, op.cursor + batchSize);
  for (let i = op.cursor; i < end; i++) {
    const c = op.candidates[i];
    const newKey = destKeyFor(op, c.key, status.dbMode, destProvider.code);
    try {
      await copyBetween({
        srcKey: c.key,
        srcProviderId: sourceProvider?.id ?? null,
        destKey: newKey,
        destProviderId: destProvider.id,
        contentType: c.mimeType ?? undefined,
      });
      const head = await headForKey(newKey, destProvider.id);
      if (!head) {
        throw new Error(`Verify that bai: object dich khong ton tai sau copy (${newKey})`);
      }
      if (head.contentLength !== c.size) {
        throw new Error(
          `Verify that bai: kich thuoc dich ${head.contentLength}B khac nguon ${c.size}B (${newKey})`
        );
      }

      // Cap nhat DB: DB mode doi provider_id (giu nguyen key); env mode doi key o cac bang lien quan.
      if (status.dbMode && destProvider.source === "db") {
        const upd: Record<string, unknown> = { storage_provider_id: destProvider.id };
        if (head.etag) upd.etag = head.etag;
        const { error } = await supabase
          .from("storage_objects")
          .update(upd)
          .eq("object_key", newKey);
        if (error) throw new Error(`Cap nhat metadata that bai: ${error.message}`);
        // Dong bo provider tren bang nguon phat (DB mode giu nguyen key): neu khong,
        // playback se presign theo kho cu da xoa -> 404 (loi da gap voi Sister Breeder).
        const { error: vsErr } = await supabase
          .from("video_sources")
          .update({ storage_provider_id: destProvider.id })
          .eq("object_key", newKey);
        if (vsErr) console.warn(`[migration] cap nhat video_sources that bai cho ${newKey}: ${vsErr.message}`);
        // Dieu chinh counters DB theo dung luong vua chuyen (nguon tru, dich cong)
        await adjustUsedByKey(newKey, destProvider.id, c.size);
        if (op.sourceProviderId) {
          await adjustUsedByKey(newKey, op.sourceProviderId, -c.size);
        }
      } else if (newKey !== c.key) {
        // Thu tu an toan: doi pointer trong pages/mangas truoc, roi doi key o storage_objects.
        await supabase.from("pages").update({ object_key: newKey }).eq("object_key", c.key);
        await supabase.from("mangas").update({ cover_image_key: newKey }).eq("cover_image_key", c.key);
        const { error } = await supabase
          .from("storage_objects")
          .update({ object_key: newKey })
          .eq("object_key", c.key);
        if (error) throw new Error(`Doi key storage_objects that bai: ${error.message}`);
      }

      if (op.deleteSource && c.key !== newKey) {
        const del = await deleteObjectsGrouped([c.key]);
        if (del.errors.length > 0) {
          op.errors.push(`${c.key}: xoa nguon that bai sau khi da verify dich (${del.errors[0]})`);
        }
      } else if (op.deleteSource && status.dbMode && destProvider.source === "db") {
        // DB mode: cung key, khac bucket — xoa ban o bucket nguon qua provider nguon.
        const srcKeyDel = c.key;
        const srcProvider = sourceProvider;
        if (srcProvider && srcProvider.id !== destProvider.id) {
          const { getAdapter } = await import("./registry");
          const adapter = await getAdapter(srcProvider);
          await adapter.deleteObjects([srcKeyDel]);
        }
      }

      op.completedCount += 1;
      op.transferredBytes += c.size;
    } catch (err) {
      op.failedCount += 1;
      op.errors.push(`${c.key}: ${err instanceof Error ? err.message : "unknown"}`);
      if (op.errors.length > 200) op.errors = op.errors.slice(-200);
    }
    op.cursor = i + 1;
  }

  if (op.cursor >= op.candidates.length) {
    op.status = op.failedCount > 0 ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
    op.completedAt = new Date().toISOString();
  } else {
    op.status = "PLANNED"; // san sang cho batch tiep theo (client goi run tiep)
  }
  await saveOperation(op);
  invalidateUsageCache();
  return op;
}
