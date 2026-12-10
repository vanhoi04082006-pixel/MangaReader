// =============================================================
// Multi-Storage Router — chon kho + tinh quota (PURE, khong IO)
//
// Moi chien thuat chon kho deu la ham thuan tren danh sach
// ProviderCapacity -> unit test duoc ma khong can DB/network.
//
// Nguyen tac: chi provider DU dung luong (used + reserved + size
// <= nguong chan) + enabled + khong read-only + khong o trang thai
// loi (neu da biet) moi duoc chon. Tat ca day -> null (tu choi
// upload an toan, khong ghi de, khong fallback tham).
// =============================================================

import type { ProviderHealth, ProviderStatus, StorageStrategy } from "./types";

export interface ProviderCapacity {
  id: string;
  code: string;
  priority: number;
  enabled: boolean;
  readOnly: boolean;
  healthStatus: ProviderHealth;
  /** Muc dich noi dung (manga|video|mixed|read_only) — mac dinh mixed neu khong khai bao. */
  mediaPurpose?: string;
  /** Bytes da xac nhan (CONFIRMED) — nguon: DB counters hoac tong hop storage_objects. */
  usedBytes: number;
  /** Bytes da giu cho upload dang thuc hien (PENDING). */
  reservedBytes: number;
  /** Nguong dung nhan upload (bytes). Vuot nguong nay -> bo qua kho. */
  thresholdBytes: number;
  /** Quota cau hinh (bytes) — thuong la free tier cua nha cung cap. */
  quotaBytes: number;
  freeQuotaBytes: number;
}

/** Dung luong hieu dung da chiem (da dung + dang giu cho). */
export function effectiveUsedBytes(p: ProviderCapacity): number {
  return Math.max(0, p.usedBytes) + Math.max(0, p.reservedBytes);
}

/** So byte con co the nhan them truoc khi cham nguong chan. */
export function availableBytes(p: ProviderCapacity): number {
  return Math.max(0, p.thresholdBytes - effectiveUsedBytes(p));
}

export function canFit(p: ProviderCapacity, sizeBytes: number): boolean {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return false;
  return effectiveUsedBytes(p) + sizeBytes <= p.thresholdBytes;
}

/** % dung so voi quota cau hinh (phuc vu nguong canh bao 70/85/95). */
export function usagePercent(p: ProviderCapacity): number {
  if (p.quotaBytes <= 0) return 0;
  return (effectiveUsedBytes(p) / p.quotaBytes) * 100;
}

/** % dung so voi nguong chan (95% cua quota mac dinh). */
export function thresholdPercent(p: ProviderCapacity): number {
  if (p.thresholdBytes <= 0) return 0;
  return (effectiveUsedBytes(p) / p.thresholdBytes) * 100;
}

export function isWritable(p: ProviderCapacity): boolean {
  return p.enabled && !p.readOnly && p.mediaPurpose !== "read_only";
}

/** Kho co duoc phep nhan loai noi dung nay khong (mac dinh mixed = ca hai). */
export function purposeAllows(p: ProviderCapacity, media?: "manga" | "video"): boolean {
  if (p.mediaPurpose === "read_only") return false;
  if (!media || !p.mediaPurpose || p.mediaPurpose === "mixed") return true;
  return p.mediaPurpose === media;
}

/**
 * Trang thai hien thi cua provider.
 * Thu tu uu tien: disabled > read_only > error > synchronizing >
 * full > nearly_full (>=85% quota) > warning (>=70% quota) > healthy.
 */
export function computeProviderStatus(
  p: ProviderCapacity & { synchronizing?: boolean }
): ProviderStatus {
  if (!p.enabled) return "disabled";
  if (p.readOnly) return "read_only";
  if (p.healthStatus === "error") return "error";
  if (p.synchronizing) return "synchronizing";
  if (effectiveUsedBytes(p) >= p.thresholdBytes && p.thresholdBytes > 0) return "full";
  const pct = usagePercent(p);
  if (pct >= 85) return "nearly_full";
  if (pct >= 70) return "warning";
  if (p.healthStatus === "unknown") return "unknown";
  return "healthy";
}

export interface SelectOptions {
  /** Manual: chi chon provider nay (theo id hoac code). */
  providerId?: string;
  providerCode?: string;
  /** Bo dem round-robin (so luot chon truoc do) — chi dung cho strategy round-robin. */
  roundRobinCounter?: number;
  /** Loc theo muc dich noi dung: kho chi nhan manga se bi loai khoi upload video va nguoc lai. */
  mediaPurpose?: "manga" | "video";
}

function writableCandidates(providers: ProviderCapacity[]): ProviderCapacity[] {
  return providers.filter(
    (p) => isWritable(p) && p.healthStatus !== "error"
  );
}

function byPriority(a: ProviderCapacity, b: ProviderCapacity): number {
  return a.priority - b.priority || a.code.localeCompare(b.code);
}

/**
 * Chon provider cho 1 upload moi.
 * Tra ve provider duoc chon hoac null neu khong co kho nao phu hop
 * (tat ca day/disabled/read-only/error) — caller phai tu choi upload.
 */
export function selectProvider(
  providers: ProviderCapacity[],
  sizeBytes: number,
  strategy: StorageStrategy,
  opts: SelectOptions = {}
): ProviderCapacity | null {
  if (strategy === "manual" || opts.providerId || opts.providerCode) {
    const target = providers.find(
      (p) =>
        (opts.providerId !== undefined && p.id === opts.providerId) ||
        (opts.providerCode !== undefined && p.code === opts.providerCode)
    );
    if (!target) return null;
    if (!isWritable(target)) return null;
    if (!purposeAllows(target, opts.mediaPurpose)) return null;
    if (target.healthStatus === "error") return null;
    return canFit(target, sizeBytes) ? target : null;
  }

  const candidates = writableCandidates(providers)
    .filter((p) => purposeAllows(p, opts.mediaPurpose) && canFit(p, sizeBytes))
    .sort(byPriority);
  if (candidates.length === 0) return null;

  switch (strategy) {
    case "priority-fill":
      return candidates[0];
    case "least-used":
      return [...candidates].sort(
        (a, b) => usagePercent(a) - usagePercent(b) || byPriority(a, b)
      )[0];
    case "max-available":
      return [...candidates].sort(
        (a, b) => availableBytes(b) - availableBytes(a) || byPriority(a, b)
      )[0];
    case "round-robin": {
      const counter = Math.max(0, Math.floor(opts.roundRobinCounter ?? 0));
      return candidates[counter % candidates.length];
    }
    default:
      return candidates[0];
  }
}

/** Co bat ky provider nao dung luong cho size nay khong (khong tinh strategy). */
export function anyProviderCanFit(providers: ProviderCapacity[], sizeBytes: number): boolean {
  return providers.some((p) => isWritable(p) && p.healthStatus !== "error" && canFit(p, sizeBytes));
}

/**
 * Reservation trong tien trinh (fallback khi chua co RPC atomic trong DB).
 * Class nay chi la logic so hoc thuan theo tung provider:
 * reserve() chi thanh cong neu khong vuot nguong — an toan truoc
 * nhieu lan goi dong thoi trong CUNG mot process Node (JS single-thread
 * lam cho doan check+cong la atomic giua hai await).
 */
export class InMemoryReservationLedger {
  private readonly reserved = new Map<string, Array<{ bytes: number; expiresAt: number }>>();

  constructor(
    private readonly capacities: () => ProviderCapacity[],
    private readonly ttlMs: number = 30 * 60 * 1000
  ) {}

  private cap(id: string): ProviderCapacity | undefined {
    return this.capacities().find((p) => p.id === id);
  }

  private prune(id: string, now: number): void {
    const list = this.reserved.get(id);
    if (!list) return;
    const alive = list.filter((e) => e.expiresAt > now);
    if (alive.length === 0) this.reserved.delete(id);
    else this.reserved.set(id, alive);
  }

  /** So byte da reserve them ngoai so lieu DB cua provider (fallback mode). */
  extraReservedBytes(id: string): number {
    const now = Date.now();
    this.prune(id, now);
    return (this.reserved.get(id) ?? []).reduce((s, e) => s + e.bytes, 0);
  }

  tryReserve(id: string, sizeBytes: number): boolean {
    const p = this.cap(id);
    if (!p) return false;
    const extra = this.extraReservedBytes(id);
    if (p.usedBytes + p.reservedBytes + extra + sizeBytes > p.thresholdBytes) return false;
    const list = this.reserved.get(id) ?? [];
    list.push({ bytes: sizeBytes, expiresAt: Date.now() + this.ttlMs });
    this.reserved.set(id, list);
    return true;
  }

  release(id: string, sizeBytes: number): void {
    const list = this.reserved.get(id);
    if (!list || list.length === 0) return;
    // Tru tu entry lon nhat truoc (release dung size da reserve luc presign)
    let remaining = sizeBytes;
    const sorted = [...list].sort((a, b) => b.bytes - a.bytes);
    const out: Array<{ bytes: number; expiresAt: number }> = [];
    for (const e of sorted) {
      if (remaining <= 0) {
        out.push(e);
        continue;
      }
      const used = Math.min(e.bytes, remaining);
      remaining -= used;
      if (e.bytes - used > 0) out.push({ bytes: e.bytes - used, expiresAt: e.expiresAt });
    }
    if (out.length === 0) this.reserved.delete(id);
    else this.reserved.set(id, out);
  }

  /** Xac nhan hoan tat: bo reserve tam (used se duoc tinh lai tu DB/confirm). */
  confirm(id: string, sizeBytes: number): void {
    this.release(id, sizeBytes);
  }

  clear(): void {
    this.reserved.clear();
  }
}
