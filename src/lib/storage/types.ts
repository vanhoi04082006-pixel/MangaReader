// =============================================================
// Multi-Storage — Core types & adapter contract
//
// StorageProviderAdapter la hop dong chuan ma moi nha cung cap
// (Cloudflare R2, Backblaze B2, Amazon S3, S3-compatible bat ky)
// phai cai dat. Business logic (router/quota/manager) KHONG biet
// provider cu the nao — chi noi chuyen qua interface nay.
// =============================================================

export type ProviderType =
  | "cloudflare-r2"
  | "backblaze-b2"
  | "amazon-s3"
  | "s3-compatible";

export const PROVIDER_TYPES: ProviderType[] = [
  "cloudflare-r2",
  "backblaze-b2",
  "amazon-s3",
  "s3-compatible",
];

/** Muc dich noi dung cua kho: manga chi nhan anh truyen, video chi nhan video/thumb, mixed ca hai, read_only khong nhan gi. */
export type MediaPurpose = "manga" | "video" | "mixed" | "read_only";

export type StorageStrategy =
  | "priority-fill"
  | "round-robin"
  | "least-used"
  | "max-available"
  | "manual";

export const STORAGE_STRATEGIES: StorageStrategy[] = [
  "priority-fill",
  "round-robin",
  "least-used",
  "max-available",
  "manual",
];

export type ProviderHealth = "healthy" | "error" | "unknown";

/** Trang thai hien thi (tinh tu dung luong + health + flags) — xem router.computeProviderStatus */
export type ProviderStatus =
  | "disabled"
  | "read_only"
  | "error"
  | "synchronizing"
  | "full"
  | "nearly_full"
  | "warning"
  | "healthy"
  | "unknown";

export interface ProviderCredentials {
  accessKeyId: string;
  secretAccessKey: string;
}

/** Cau hinh ket noi day du cua 1 provider (resolve o server, KHONG bao gio tra ve client). */
export interface ProviderConnectionConfig {
  providerType: ProviderType;
  bucket: string;
  endpoint: string;
  region: string;
  credentials: ProviderCredentials;
}

export interface ObjectHead {
  contentLength: number;
  contentType?: string;
  etag?: string;
  lastModified?: Date;
  metadata?: Record<string, string>;
}

export interface ListPage {
  keys: string[];
  sizes: number[];
  etags: Array<string | undefined>;
  continuationToken?: string;
  truncated: boolean;
}

export interface DeleteBatchResult {
  deletedKeys: string[];
  errors: string[];
}

export interface PresignPutParams {
  key: string;
  contentType: string;
  contentLength?: number;
  expiresIn?: number;
  cacheControl?: string;
  metadata?: Record<string, string>;
}

/**
 * Hop dong chuan cua 1 storage provider.
 * Moi thao tac nhan/gui qua interface nay — khong provider nao
 * duoc tu xu ly quota/routing (viec cua StorageManager/Router).
 */
export interface StorageProviderAdapter {
  readonly providerType: ProviderType;
  /** Kiem tra bucket ton tai + credentials dung. Nem loi co `code` ro rang khi sai. */
  testConnection(): Promise<{ bucketExists: boolean }>;
  headBucket(): Promise<boolean>;
  presignPut(params: PresignPutParams): Promise<string>;
  presignGet(key: string, expiresIn?: number): Promise<string>;
  putObject(params: {
    key: string;
    body: Buffer | Uint8Array;
    contentType: string;
    cacheControl?: string;
    metadata?: Record<string, string>;
  }): Promise<{ etag?: string }>;
  /** Upload tu stream (copy giua cac kho, file lon khong vao RAM). Tra ve so byte da ghi neu biet. */
  putObjectStream(params: {
    key: string;
    body: NodeJS.ReadableStream;
    contentLength?: number;
    contentType: string;
    cacheControl?: string;
    metadata?: Record<string, string>;
  }): Promise<{ etag?: string }>;
  getObjectStream(key: string): Promise<NodeJS.ReadableStream | null>;
  headObject(key: string): Promise<ObjectHead | null>;
  deleteObjects(keys: string[]): Promise<DeleteBatchResult>;
  /** Copy trong CUNG bucket (CopyObject server-side). */
  copyObject(srcKey: string, destKey: string, contentType?: string): Promise<void>;
  listObjectsPage(opts: {
    prefix?: string;
    continuationToken?: string;
    maxKeys?: number;
  }): Promise<ListPage>;
}

/** Loi da chuan hoa tu moi provider — message khong chua credentials. */
export class StorageProviderError extends Error {
  readonly code: string;
  readonly providerType?: ProviderType;
  constructor(message: string, code: string, providerType?: ProviderType) {
    super(message);
    this.name = "StorageProviderError";
    this.code = code;
    this.providerType = providerType;
  }
}

/** 1 GiB theo dung quy uoc hien tai cua app (1024^3). Ghi ro trong docs: GB o day = GiB. */
export const GIB = 1024 * 1024 * 1024;

export function gbToBytes(gb: number): number {
  return Math.round(gb * GIB);
}

/**
 * 1 GB thap phan = 10^9 bytes — don vi dung cho FREE TIER cua nha cung cap.
 * Cloudflare lam tron len don vi GB ke tiep khi tinh tien (10.1GB -> tinh 11
 * GB-month), nen de dam bao KHONG ton chi phi, cap phai tinh theo GB thap
 * phan: free tier 10GB = dung 10.000.000.000 bytes (it hon 10 GiB ~737MB).
 */
export const GB_DECIMAL = 1_000_000_000;

export function gbDecimalToBytes(gb: number): number {
  return Math.round(gb * GB_DECIMAL);
}
