// GET /api/storage/providers — tong quan multi-storage (admin only)
// POST /api/storage/providers — them kho moi (ma hoa credentials truoc khi luu)
import { NextRequest, NextResponse } from "next/server";
import {
  ok, fail, parseBody, requireAdmin, requireAdminMutation, withErrorHandling, ApiError,
} from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { storageProviderCreateSchema } from "@/schemas/storage";
import { encryptSecret, maskSecret, parseEncryptionKey } from "@/lib/storage/crypto";
import {
  assertEndpointDnsPublic,
  validateStorageEndpoint,
} from "@/lib/storage/endpoint";
import {
  getOverviewDto,
  invalidateUsageCache,
  testProviderConfig,
} from "@/lib/storage/manager";
import {
  getDbModeStatus,
  invalidateRegistryCache,
} from "@/lib/storage/registry";
import { gbToBytes, StorageProviderError } from "@/lib/storage/types";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireAdmin(req);
  return ok(await getOverviewDto());
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

function slugifyCode(name: string, providerType: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${providerType}-${slug || "storage"}-${Math.random().toString(36).slice(2, 8)}`;
}

export const POST = withErrorHandling(async (req: NextRequest) => {
  const user = await requireAdminMutation(req);
  const rl = await hitRateLimit(`storage-admin:${user.id}`, RATE_LIMITS.storageAdmin.limit, RATE_LIMITS.storageAdmin.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều thao tác quản lý lưu trữ, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }

  const input = await parseBody(req, storageProviderCreateSchema);

  const dbStatus = await getDbModeStatus(true);
  if (!dbStatus.providersTable) {
    return fail(
      "Chưa chạy migration 0003_multi_storage.sql trên Supabase — chưa thể lưu cấu hình kho trong DB. " +
        "Mở Supabase Dashboard → SQL Editor → dán nội dung supabase/migrations/0003_multi_storage.sql → Run. " +
        "Trong lúc chờ, R2/B2 khai trong .env vẫn hoạt động ở chế độ env fallback.",
      503,
      "storage_db_not_migrated"
    );
  }

  const encKey = parseEncryptionKey(process.env.STORAGE_ENCRYPTION_KEY);
  if (!encKey) {
    return fail(
      "STORAGE_ENCRYPTION_KEY chưa hợp lệ (cần 32 byte: hex 64 ký tự) — không thể mã hóa credentials để lưu DB. " +
        "Tạo bằng: openssl rand -hex 32",
      500,
      "encryption_key_invalid"
    );
  }

  const endpointCheck = validateStorageEndpoint(input.endpoint, {
    allowHttp: process.env.NODE_ENV !== "production",
  });
  if (!endpointCheck.ok) {
    return fail(`Endpoint không hợp lệ: ${endpointCheck.error}`, 400, "bad_endpoint");
  }
  try {
    await assertEndpointDnsPublic(endpointCheck.hostname!);
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Endpoint không truy cập được.", 400, "bad_endpoint");
  }

  const region =
    input.region?.trim() ||
    (input.providerType === "cloudflare-r2" ? "auto" : input.providerType === "backblaze-b2" ? "us-east-005" : "us-east-1");

  // Test ket noi TRUOC khi luu — sai credentials/bucket thi bao loi ngay, khong luu rac.
  try {
    await testProviderConfig({
      providerType: input.providerType,
      bucket: input.bucket,
      endpoint: endpointCheck.url!,
      region,
      credentials: {
        accessKeyId: input.accessKeyId,
        secretAccessKey: input.secretAccessKey,
      },
    });
  } catch (err) {
    if (err instanceof StorageProviderError) {
      const status = err.code === "AUTH_FAILED" ? 401 : err.code === "BUCKET_NOT_FOUND" ? 404 : 502;
      return fail(err.message, status, err.code.toLowerCase());
    }
    throw err;
  }

  // Bytes chinh xac (thap phan) thang truong GB khi ca hai deu duoc gui len
  const freeBytes = input.freeQuotaBytes ?? gbToBytes(input.freeQuotaGb);
  const quotaB = input.quotaBytes ?? gbToBytes(input.quotaGb);
  const thrB = input.thresholdBytes ?? gbToBytes(input.thresholdGb);
  if (thrB > quotaB) {
    return fail("Ngưỡng ngừng upload phải nhỏ hơn hoặc bằng hạn mức cấu hình.", 400, "bad_threshold");
  }

  const code = slugifyCode(input.name, input.providerType);
  const { data, error } = await supabase
    .from("storage_providers")
    .insert({
      code,
      name: input.name,
      provider_type: input.providerType,
      bucket_name: input.bucket,
      endpoint: endpointCheck.url!,
      region,
      credential_source: "db",
      encrypted_access_key_id: encryptSecret(input.accessKeyId, process.env.STORAGE_ENCRYPTION_KEY),
      encrypted_secret_access_key: encryptSecret(input.secretAccessKey, process.env.STORAGE_ENCRYPTION_KEY),
      free_quota_bytes: freeBytes,
      quota_bytes: quotaB,
      threshold_bytes: thrB,
      priority: input.priority,
      enabled: input.enabled,
      read_only: input.readOnly,
      health_status: "healthy",
      last_health_check_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error) throw new ApiError(`Thêm kho lưu trữ thất bại: ${error.message}`, 500);

  invalidateRegistryCache();
  invalidateUsageCache();
  const overview = await getOverviewDto();
  const created = (overview.providers as Array<Record<string, unknown>>).find(
    (p) => p.id === (data as { id: string }).id
  );
  return ok(
    { provider: created ?? null, accessKeyMasked: maskSecret(input.accessKeyId) },
    { status: 201 }
  );
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
