// =============================================================
// Legacy shim — giu API cu cua lib/r2.ts de khong vo scripts va
// caller chua chuyen (scripts/setup-r2.ts, health ready...).
// Moi ham o day delegate sang StorageManager (multi-provider):
//   presignGetMany/deleteObjects/headObject tu dong dung dung kho
//   (provider_id trong DB > prefix key > provider mac dinh R2).
// Code moi nen import truc tiep tu lib/storage/manager + registry.
// =============================================================

import {
  CreateBucketCommand,
  GetBucketCorsCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getEnv } from "@/lib/env";
import {
  copyBetween,
  deleteObjectsGrouped,
  headForKey,
  presignGetManyForKeys,
  presignPutFor,
} from "./manager";
import {
  defaultProvider,
  getAdapter,
  getProviderByIdOrCode,
  listProviders,
} from "./registry";

function legacyR2Client(): { client: S3Client; bucket: string } {
  const env = getEnv();
  if (!env.r2.accessKeyId || !env.r2.secretAccessKey || !env.r2.endpoint) {
    throw new Error("[r2-shim] Cấu hình R2 chưa đầy đủ (kiểm tra các biến R2_* trong .env)");
  }
  const client = new S3Client({
    region: "auto",
    endpoint: env.r2.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.r2.accessKeyId,
      secretAccessKey: env.r2.secretAccessKey,
    },
  });
  return { client, bucket: env.r2.bucket ?? "manga-storage" };
}

/** @deprecated Dung StorageManager thay the. Chi con scripts dung client truc tiep. */
export function r2(): S3Client {
  return legacyR2Client().client;
}

const IMAGE_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
};

export function extFromMime(mime: string): string | null {
  return IMAGE_EXT[mime.toLowerCase()] ?? null;
}

function rand(len: number): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export function pageObjectKey(mangaId: string, chapterId: string, seq: number, ext: string): string {
  return `mangas/${mangaId}/chapters/${chapterId}/p${String(seq).padStart(4, "0")}-${rand(8)}.${ext}`;
}

export function coverObjectKey(mangaId: string, ext: string): string {
  return `mangas/${mangaId}/covers/cover-${rand(8)}.${ext}`;
}

async function requireDefaultProvider() {
  const providers = await listProviders();
  const provider = defaultProvider(providers.filter((p) => p.enabled)) ?? defaultProvider(providers);
  if (!provider) {
    throw new Error("[r2-shim] Chưa cấu hình kho lưu trữ nào (R2_* / B2_* hoặc Admin > Quản lý lưu trữ).");
  }
  return provider;
}

export async function presignPut(params: {
  key: string;
  contentType: string;
  contentLength?: number;
  expiresIn?: number;
  providerId?: string;
}): Promise<string> {
  const provider = params.providerId
    ? await getProviderByIdOrCode(params.providerId)
    : await requireDefaultProvider();
  if (!provider) throw new Error("[r2-shim] Không xác định được provider để cấp presigned PUT.");
  return presignPutFor(provider, params);
}

export async function presignGet(key: string, expiresIn?: number): Promise<string> {
  const [url] = await presignGetManyForKeys([{ key }]);
  void expiresIn; // manager dung SIGNED_URL_EXPIRY_SECONDS tu env
  return url;
}

export async function presignGetMany(keys: string[], _expiresIn?: number): Promise<string[]> {
  void _expiresIn;
  return presignGetManyForKeys(keys);
}

export async function deleteObjects(keys: string[]): Promise<{
  deleted: number;
  deletedKeys: string[];
  errors: string[];
}> {
  const res = await deleteObjectsGrouped(keys);
  return { deleted: res.deletedKeys.length, deletedKeys: res.deletedKeys, errors: res.errors };
}

export async function copyObject(srcKey: string, destKey: string, contentType?: string): Promise<void> {
  await copyBetween({ srcKey, destKey, contentType });
}

export async function headObject(
  key: string,
  providerId?: string | null
): Promise<{ contentLength: number; contentType?: string; etag?: string } | null> {
  const head = await headForKey(key, providerId ?? null);
  if (!head) return null;
  return { contentLength: head.contentLength, contentType: head.contentType, etag: head.etag };
}

export interface ListPage {
  keys: string[];
  sizes: number[];
  continuationToken?: string;
  truncated: boolean;
}

export async function listObjectsPage(opts: {
  prefix?: string;
  continuationToken?: string;
  maxKeys?: number;
  providerId?: string;
}): Promise<ListPage> {
  const provider = opts.providerId
    ? await getProviderByIdOrCode(opts.providerId)
    : await requireDefaultProvider();
  if (!provider) throw new Error("[r2-shim] Không xác định được provider để liệt kê objects.");
  const adapter = await getAdapter(provider);
  const page = await adapter.listObjectsPage(opts);
  return {
    keys: page.keys,
    sizes: page.sizes,
    continuationToken: page.continuationToken,
    truncated: page.truncated,
  };
}

export async function headBucket(): Promise<boolean> {
  try {
    const provider = await requireDefaultProvider();
    const adapter = await getAdapter(provider);
    return adapter.headBucket();
  } catch {
    return false;
  }
}

// ---- Bucket admin cho R2 mac dinh (scripts/setup-r2.ts) --------

export async function createBucketIfMissing(): Promise<"exists" | "created"> {
  const { client, bucket } = legacyR2Client();
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    return "exists";
  } catch (err) {
    const name = (err as { name?: string }).name ?? "";
    if (name !== "NotFound" && name !== "NoSuchBucket") throw err;
  }
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  return "created";
}

export async function putBucketCors(allowedOrigins: string[]): Promise<void> {
  const { client, bucket } = legacyR2Client();
  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: allowedOrigins,
            AllowedMethods: ["GET", "PUT", "HEAD"],
            AllowedHeaders: ["*"],
            ExposeHeaders: ["ETag"],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    })
  );
}

export async function getBucketCors(): Promise<unknown> {
  const { client, bucket } = legacyR2Client();
  try {
    const res = await client.send(new GetBucketCorsCommand({ Bucket: bucket }));
    return res.CORSRules ?? [];
  } catch {
    return null;
  }
}
