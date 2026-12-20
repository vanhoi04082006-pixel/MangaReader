// =============================================================
// Multi-Storage — Generic S3-compatible adapter
//
// MOT implementation duy nhat cho ca Cloudflare R2, Backblaze B2,
// Amazon S3 va S3-compatible khac (MinIO, Oracle...) — chi khac
// nhau o cach tao S3Client (endpoint/region/path-style).
// Them provider moi = them 1 dong vao PROVIDER_FACTORIES ben duoi,
// KHONG copy business logic.
//
// Retry: chi cac loi tam thoi (5xx, 429, timeout, mang) moi retry
// voi exponential backoff + attempt gioi han. Loi xac thuc/quota
// khong retry (retry vo ich + co nguy co ghi trung).
// =============================================================

import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  StorageProviderError,
  type DeleteBatchResult,
  type ListPage,
  type ObjectHead,
  type PresignPutParams,
  type ProviderConnectionConfig,
  type ProviderType,
  type StorageProviderAdapter,
} from "./types";

const DEFAULT_PUT_CACHE_CONTROL = "private, max-age=604800";
const DEFAULT_GET_CACHE_CONTROL = "private, max-age=86400";

interface AwsErrorLike {
  name?: string;
  Code?: string;
  $metadata?: { httpStatusCode?: number };
  message?: string;
}

export function isRetryableStorageError(err: unknown): boolean {
  const e = err as AwsErrorLike;
  const status = e?.$metadata?.httpStatusCode;
  if (status === 429 || (status !== undefined && status >= 500)) return true;
  const name = e?.name ?? e?.Code ?? "";
  return [
    "Throttling",
    "ThrottlingException",
    "RequestTimeout",
    "RequestTimeoutException",
    "NetworkingError",
    "TimeoutError",
    "ECONNRESET",
    "ETIMEDOUT",
    "EAI_AGAIN",
  ].some((n) => name.includes(n));
}

export function normalizeStorageError(
  err: unknown,
  providerType: ProviderType,
  context: string
): StorageProviderError {
  if (err instanceof StorageProviderError) return err;
  const e = err as AwsErrorLike;
  const status = e?.$metadata?.httpStatusCode;
  const name = e?.name ?? e?.Code ?? "";
  const msg = e?.message ?? "unknown error";
  // Khong dua message tho cua SDK len thang UI neu co chua credentials —
  // SDK khong bao gio echo secret, nhung van cat ngan + bo dau neu co auth header.
  const safeMsg = msg.replace(/AWS4-HMAC-SHA256[^\s]*/g, "[signed]").slice(0, 300);

  if (
    status === 401 ||
    status === 403 ||
    ["InvalidAccessKeyId", "SignatureDoesNotMatch", "AccessDenied", "InvalidClientTokenId"].includes(name)
  ) {
    return new StorageProviderError(
      `${context}: xac thuc that bai (${providerType}, HTTP ${status ?? "?"}). Kiem tra Access Key/Secret va quyen tren bucket.`,
      "AUTH_FAILED",
      providerType
    );
  }
  if (status === 404 || ["NoSuchBucket", "NotFound"].includes(name)) {
    return new StorageProviderError(
      `${context}: khong tim thay bucket/object (HTTP 404).`,
      "NOT_FOUND",
      providerType
    );
  }
  if (status === 429 || name.includes("Throttling")) {
    return new StorageProviderError(
      `${context}: nha cung cap gioi han toc do (429). Hay thu lai sau.`,
      "RATE_LIMITED",
      providerType
    );
  }
  if (status !== undefined && status >= 500) {
    return new StorageProviderError(
      `${context}: loi phia nha cung cap (HTTP ${status}).`,
      "PROVIDER_5XX",
      providerType
    );
  }
  return new StorageProviderError(`${context}: ${safeMsg}`, "UNKNOWN", providerType);
}

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {}
): Promise<T> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const base = opts.baseDelayMs ?? 250;
  const sleep = opts.sleep ?? defaultSleep;
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i === attempts - 1 || !isRetryableStorageError(err)) throw err;
      const delay = base * 2 ** i + Math.floor(Math.random() * 100);
      await sleep(delay);
    }
  }
  throw lastErr;
}

class GenericS3Adapter implements StorageProviderAdapter {
  readonly providerType: ProviderType;
  private readonly client: S3Client;
  private readonly bucket: string;
  /**
   * Cache URL da ky theo object key de URL ON DINH trong khung han cua no:
   * trinh duyet moi cache duoc anh/video giua cac lan mo (URL doi moi lan
   * thi cache vo dung). TTL = expiresIn - 10 phut du an toan.
   */
  private readonly presignGetCache = new Map<string, { url: string; at: number; ttlMs: number }>();
  private static readonly PRESIGN_CACHE_MAX = 2000;

  constructor(private readonly config: ProviderConnectionConfig) {
    this.providerType = config.providerType;
    this.bucket = config.bucket;
    const { accessKeyId, secretAccessKey } = config.credentials;
    if (!accessKeyId || !secretAccessKey) {
      throw new StorageProviderError(
        "Thieu Access Key ID / Secret Access Key cho provider.",
        "MISSING_CREDENTIALS",
        config.providerType
      );
    }
    if (!config.bucket) {
      throw new StorageProviderError("Thieu ten bucket.", "MISSING_BUCKET", config.providerType);
    }
    const region =
      config.providerType === "cloudflare-r2"
        ? config.region || "auto"
        : config.region || "us-east-1";
    this.client = new S3Client({
      region,
      endpoint: config.endpoint || undefined,
      // R2/B2/generic: path-style tuong thich rong; Amazon S3: virtual-hosted mac dinh.
      forcePathStyle: config.providerType !== "amazon-s3",
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  private async send<T>(cmd: unknown, context: string): Promise<T> {
    try {
      return (await withRetry(() => this.client.send(cmd as never))) as T;
    } catch (err) {
      throw normalizeStorageError(err, this.providerType, context);
    }
  }

  async testConnection(): Promise<{ bucketExists: boolean }> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return { bucketExists: true };
    } catch (err) {
      const e = err as AwsErrorLike;
      const status = e?.$metadata?.httpStatusCode;
      if (status === 404 || e?.name === "NotFound" || e?.Code === "NoSuchBucket") {
        return { bucketExists: false };
      }
      throw normalizeStorageError(err, this.providerType, "Test ket noi");
    }
  }

  async headBucket(): Promise<boolean> {
    return (await this.testConnection()).bucketExists;
  }

  async presignPut(params: PresignPutParams): Promise<string> {
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ContentType: params.contentType,
      ...(params.contentLength ? { ContentLength: params.contentLength } : {}),
      CacheControl: params.cacheControl ?? DEFAULT_PUT_CACHE_CONTROL,
      ...(params.metadata ? { Metadata: params.metadata } : {}),
    });
    return getSignedUrl(this.client, cmd, { expiresIn: params.expiresIn ?? 15 * 60 });
  }

  async presignGet(key: string, expiresIn?: number): Promise<string> {
    const ttlSec = expiresIn ?? 3600;
    const cached = this.presignGetCache.get(key);
    if (cached && Date.now() - cached.at < cached.ttlMs) return cached.url;

    const cmd = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      // Ghi de Cache-Control khi doc: trinh duyet cache duoc theo signed URL
      // (voi URL on dinh ben duoi), giam request egress toi provider.
      ResponseCacheControl: DEFAULT_GET_CACHE_CONTROL,
    });
    const url = await getSignedUrl(this.client, cmd, { expiresIn: ttlSec });

    if (this.presignGetCache.size >= GenericS3Adapter.PRESIGN_CACHE_MAX) this.presignGetCache.clear();
    this.presignGetCache.set(key, { url, at: Date.now(), ttlMs: Math.max(0, ttlSec * 1000 - 10 * 60 * 1000) });
    return url;
  }

  async putObject(params: {
    key: string;
    body: Buffer | Uint8Array;
    contentType: string;
    cacheControl?: string;
    metadata?: Record<string, string>;
  }): Promise<{ etag?: string }> {
    const res = await this.send<{ ETag?: string }>(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: params.key,
        Body: params.body,
        ContentType: params.contentType,
        CacheControl: params.cacheControl ?? DEFAULT_PUT_CACHE_CONTROL,
        ...(params.metadata ? { Metadata: params.metadata } : {}),
      }),
      "Upload object"
    );
    return { etag: res.ETag };
  }

  async putObjectStream(params: {
    key: string;
    body: NodeJS.ReadableStream;
    contentLength?: number;
    contentType: string;
    cacheControl?: string;
    metadata?: Record<string, string>;
  }): Promise<{ etag?: string }> {
    const res = await this.send<{ ETag?: string }>(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: params.key,
        // SDK nhan Node ReadableStream o runtime; type giao nhau giua cac ban SDK -> cast qua never
        Body: params.body as never,
        ...(params.contentLength !== undefined
          ? { ContentLength: params.contentLength }
          : {}),
        ContentType: params.contentType,
        CacheControl: params.cacheControl ?? DEFAULT_PUT_CACHE_CONTROL,
        ...(params.metadata ? { Metadata: params.metadata } : {}),
      }),
      "Upload object (stream)"
    );
    return { etag: res.ETag };
  }

  async getObjectStream(key: string): Promise<NodeJS.ReadableStream | null> {
    try {
      const res = await this.send<{ Body?: unknown }>(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        "Tai object"
      );
      return (res.Body as NodeJS.ReadableStream | undefined) ?? null;
    } catch (err) {
      if (err instanceof StorageProviderError && err.code === "NOT_FOUND") return null;
      throw err;
    }
  }

  async headObject(key: string): Promise<ObjectHead | null> {
    try {
      const res = await this.send<{
        ContentLength?: number;
        ContentType?: string;
        ETag?: string;
        LastModified?: Date;
        Metadata?: Record<string, string>;
      }>(new HeadObjectCommand({ Bucket: this.bucket, Key: key }), "Head object");
      return {
        contentLength: res.ContentLength ?? 0,
        contentType: res.ContentType ?? undefined,
        etag: res.ETag,
        lastModified: res.LastModified,
        metadata: res.Metadata,
      };
    } catch (err) {
      if (err instanceof StorageProviderError && err.code === "NOT_FOUND") return null;
      throw err;
    }
  }

  async deleteObjects(keys: string[]): Promise<DeleteBatchResult> {
    const deletedKeys: string[] = [];
    const errors: string[] = [];
    for (let i = 0; i < keys.length; i += 1000) {
      const chunk = keys.slice(i, i + 1000);
      if (chunk.length === 0) continue;
      try {
        const res = await this.send<{
          Deleted?: Array<{ Key?: string }>;
          Errors?: Array<{ Key?: string; Message?: string }>;
        }>(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: false },
          }),
          "Xoa objects"
        );
        for (const d of res.Deleted ?? []) if (d.Key) deletedKeys.push(d.Key);
        for (const e of res.Errors ?? []) errors.push(`${e.Key}: ${e.Message ?? "unknown"}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown";
        for (const k of chunk) errors.push(`${k}: ${msg}`);
      }
    }
    return { deletedKeys, errors };
  }

  async copyObject(srcKey: string, destKey: string, contentType?: string): Promise<void> {
    await this.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        CopySource: `/${this.bucket}/${encodeURI(srcKey)}`,
        Key: destKey,
        ...(contentType ? { ContentType: contentType, MetadataDirective: "REPLACE" } : {}),
      }),
      "Copy object"
    );
  }

  async listObjectsPage(opts: {
    prefix?: string;
    continuationToken?: string;
    maxKeys?: number;
  }): Promise<ListPage> {
    const res = await this.send<{
      Contents?: Array<{ Key?: string; Size?: number; ETag?: string }>;
      IsTruncated?: boolean;
      NextContinuationToken?: string;
    }>(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: opts.prefix,
        ContinuationToken: opts.continuationToken,
        MaxKeys: opts.maxKeys ?? 1000,
      }),
      "Liet ke objects"
    );
    const contents = (res.Contents ?? []).filter((o) => Boolean(o.Key));
    return {
      keys: contents.map((o) => o.Key ?? ""),
      sizes: contents.map((o) => o.Size ?? 0),
      etags: contents.map((o) => o.ETag),
      continuationToken: res.IsTruncated ? res.NextContinuationToken : undefined,
      truncated: Boolean(res.IsTruncated),
    };
  }
}

/** Dung de mo rong: provider moi cung S3 API chi can khai bao o day. */
export function createAdapter(config: ProviderConnectionConfig): StorageProviderAdapter {
  return new GenericS3Adapter(config);
}

export type { GenericS3Adapter };
