// GET/PATCH/DELETE /api/storage/providers/:id — chi tiet / sua / xoa kho
import { NextRequest, NextResponse } from "next/server";
import {
  ok, fail, parseBody, requireAdmin, requireAdminMutation, requireAdminDestructive,
  withErrorHandling, ApiError,
} from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { storageProviderUpdateSchema } from "@/schemas/storage";
import { encryptSecret, parseEncryptionKey } from "@/lib/storage/crypto";
import {
  assertEndpointDnsPublic,
  validateStorageEndpoint,
} from "@/lib/storage/endpoint";
import {
  getOverviewDto,
  invalidateUsageCache,
} from "@/lib/storage/manager";
import {
  getDbModeStatus,
  getProviderByIdOrCode,
  invalidateAdapterCache,
  invalidateRegistryCache,
} from "@/lib/storage/registry";
import { gbToBytes } from "@/lib/storage/types";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function rateLimitOr429(req: NextRequest, userId: string) {
  const rl = await hitRateLimit(`storage-admin:${userId}`, RATE_LIMITS.storageAdmin.limit, RATE_LIMITS.storageAdmin.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều thao tác quản lý lưu trữ, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }
  return null;
}

export const GET = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdmin(req);
  const { id } = await ctx.params;
  const provider = await getProviderByIdOrCode(id);
  if (!provider) return fail("Không tìm thấy kho lưu trữ.", 404, "not_found");
  const overview = await getOverviewDto();
  const dto = (overview.providers as Array<Record<string, unknown>>).find(
    (p) => p.id === provider.id || p.code === provider.code
  );
  return ok({ provider: dto ?? null });
});

export const PATCH = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireAdminMutation(req);
  const limited = await rateLimitOr429(req, user.id);
  if (limited) return limited;

  const { id } = await ctx.params;
  const input = await parseBody(req, storageProviderUpdateSchema);
  const provider = await getProviderByIdOrCode(id);
  if (!provider) return fail("Không tìm thấy kho lưu trữ.", 404, "not_found");

  const dbStatus = await getDbModeStatus(true);
  if (!dbStatus.providersTable || provider.source !== "db") {
    return fail(
      "Kho này đang được quản lý qua biến môi trường (.env) — chưa thể sửa qua Admin. " +
        "Hãy chạy migration 0003 để chuyển sang lưu cấu hình trong DB, hoặc sửa trực tiếp trong .env rồi khởi động lại.",
      409,
      "env_managed"
    );
  }
  const envManagedCreds = provider.credentialSource === "env";
  if (envManagedCreds && (input.bucket !== undefined || input.endpoint !== undefined || input.accessKeyId || input.secretAccessKey)) {
    return fail(
      "Bucket/endpoint/credentials của kho seed từ .env không sửa qua UI được — hãy sửa trong .env (R2_* / B2_*). " +
        "Các trường ngưỡng dung lượng, priority, bật/tắt vẫn sửa được bình thường.",
      409,
      "env_managed"
    );
  }

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) update.name = input.name;
  if (input.bucket !== undefined) update.bucket_name = input.bucket;
  if (input.region !== undefined) update.region = input.region;
  if (input.priority !== undefined) update.priority = input.priority;
  if (input.enabled !== undefined) update.enabled = input.enabled;
  if (input.readOnly !== undefined) update.read_only = input.readOnly;
  if (input.freeQuotaGb !== undefined) update.free_quota_bytes = gbToBytes(input.freeQuotaGb);
  if (input.quotaGb !== undefined) update.quota_bytes = gbToBytes(input.quotaGb);
  if (input.thresholdGb !== undefined) update.threshold_bytes = gbToBytes(input.thresholdGb);
  // Bytes chinh xac thang truong GB
  if (input.freeQuotaBytes !== undefined) update.free_quota_bytes = input.freeQuotaBytes;
  if (input.quotaBytes !== undefined) update.quota_bytes = input.quotaBytes;
  if (input.thresholdBytes !== undefined) update.threshold_bytes = input.thresholdBytes;

  // Kiem tra cheo threshold <= quota neu chi sua mot trong hai
  const newQuota =
    input.quotaBytes ?? (input.quotaGb !== undefined ? gbToBytes(input.quotaGb) : provider.quotaBytes);
  const newThreshold =
    input.thresholdBytes ??
    (input.thresholdGb !== undefined ? gbToBytes(input.thresholdGb) : provider.thresholdBytes);
  if (newThreshold > newQuota) {
    return fail("Ngưỡng ngừng upload phải nhỏ hơn hoặc bằng hạn mức cấu hình.", 400, "bad_threshold");
  }

  if (input.endpoint !== undefined) {
    const endpointCheck = validateStorageEndpoint(input.endpoint, {
      allowHttp: process.env.NODE_ENV !== "production",
    });
    if (!endpointCheck.ok) return fail(`Endpoint không hợp lệ: ${endpointCheck.error}`, 400, "bad_endpoint");
    try {
      await assertEndpointDnsPublic(endpointCheck.hostname!);
    } catch (err) {
      return fail(err instanceof Error ? err.message : "Endpoint không truy cập được.", 400, "bad_endpoint");
    }
    update.endpoint = endpointCheck.url;
  }

  if (input.accessKeyId && input.secretAccessKey) {
    if (!parseEncryptionKey(process.env.STORAGE_ENCRYPTION_KEY)) {
      return fail(
        "STORAGE_ENCRYPTION_KEY chưa hợp lệ (cần 32 byte hex) — không thể mã hóa credentials mới.",
        500,
        "encryption_key_invalid"
      );
    }
    update.encrypted_access_key_id = encryptSecret(input.accessKeyId, process.env.STORAGE_ENCRYPTION_KEY);
    update.encrypted_secret_access_key = encryptSecret(input.secretAccessKey, process.env.STORAGE_ENCRYPTION_KEY);
    update.credential_source = "db";
    update.health_status = "unknown";
  }

  const { error } = await supabase.from("storage_providers").update(update).eq("id", provider.id);
  if (error) throw new ApiError(`Cập nhật kho thất bại: ${error.message}`, 500);

  invalidateRegistryCache();
  invalidateAdapterCache(provider.id);
  invalidateUsageCache();

  const overview = await getOverviewDto();
  const dto = (overview.providers as Array<Record<string, unknown>>).find((p) => p.id === provider.id);
  return ok({ provider: dto ?? null });
});

export const DELETE = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireAdminDestructive(req);
  const limited = await rateLimitOr429(req, user.id);
  if (limited) return limited;

  const { id } = await ctx.params;
  const provider = await getProviderByIdOrCode(id);
  if (!provider) return fail("Không tìm thấy kho lưu trữ.", 404, "not_found");

  const dbStatus = await getDbModeStatus(true);
  if (!dbStatus.providersTable || provider.source !== "db") {
    return fail(
      "Kho này được quản lý qua .env nên không xóa qua Admin được — hãy bỏ cấu hình trong .env nếu không còn dùng.",
      409,
      "env_managed"
    );
  }

  // Chan xoa khi con objects tham chieu (DB mode co cot provider_id)
  if (dbStatus.providerIdColumn) {
    const { count, error } = await supabase
      .from("storage_objects")
      .select("*", { count: "exact", head: true })
      .eq("storage_provider_id", provider.id);
    if (error) throw new ApiError(`Kiểm tra tham chiếu thất bại: ${error.message}`, 500);
    if ((count ?? 0) > 0) {
      return fail(
        `Kho đang chứa ${count} object được quản lý — hãy di chuyển hết dữ liệu sang kho khác (Storage Manager → Di chuyển) rồi mới xóa cấu hình.`,
        409,
        "provider_in_use"
      );
    }
  }

  const { error } = await supabase.from("storage_providers").delete().eq("id", provider.id);
  if (error) throw new ApiError(`Xóa kho thất bại: ${error.message}`, 500);

  invalidateRegistryCache();
  invalidateAdapterCache(provider.id);
  invalidateUsageCache();
  return ok({ deleted: true, id: provider.id });
});
