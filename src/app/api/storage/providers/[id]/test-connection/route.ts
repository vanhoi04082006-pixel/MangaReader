// POST /api/storage/providers/:id/test-connection
// Mac dinh test bang cau hinh da luu; neu body gui credentials/endpoint moi
// thi test bang gia tri do (chua luu) — dung cho man hinh Edit + Rotate.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, fail, parseBody, requireAdminMutation, withErrorHandling } from "@/lib/api";
import {
  assertEndpointDnsPublic,
  validateStorageEndpoint,
} from "@/lib/storage/endpoint";
import {
  checkProviderHealth,
  testProviderConfig,
} from "@/lib/storage/manager";
import {
  getProviderByIdOrCode,
  resolveCredentialsFromRow,
} from "@/lib/storage/registry";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z
  .object({
    bucket: z.string().trim().min(1).max(128).optional(),
    endpoint: z.string().trim().max(500).optional(),
    region: z.string().trim().max(64).optional().nullable(),
    accessKeyId: z.string().trim().min(1).max(512).optional(),
    secretAccessKey: z.string().min(1).max(512).optional(),
  })
  .optional()
  .nullable();

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireAdminMutation(req);
  const rl = await hitRateLimit(`storage-test:${user.id}`, RATE_LIMITS.storageTest.limit, RATE_LIMITS.storageTest.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều lần test kết nối, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }

  const { id } = await ctx.params;
  const provider = await getProviderByIdOrCode(id);
  if (!provider) return fail("Không tìm thấy kho lưu trữ.", 404, "not_found");

  const body = await parseBody(req, bodySchema).catch(() => null);
  const hasOverrides = Boolean(body?.accessKeyId || body?.endpoint || body?.bucket);

  if (!hasOverrides) {
    const health = await checkProviderHealth(provider);
    if (health.ok) {
      return ok({ ok: true, bucketExists: true, checkedAt: health.checkedAt });
    }
    const status = health.errorCode === "AUTH_FAILED" ? 401 : health.errorCode === "BUCKET_NOT_FOUND" ? 404 : 502;
    return ok(
      { ok: false, errorCode: health.errorCode ?? "UNKNOWN", message: "Kiểm tra kết nối thất bại — xem nhật ký máy chủ để biết chi tiết.", checkedAt: health.checkedAt },
      { status }
    );
  }

  const endpointRaw = body?.endpoint ?? provider.endpoint;
  const endpointCheck = validateStorageEndpoint(endpointRaw, {
    allowHttp: process.env.NODE_ENV !== "production",
  });
  if (!endpointCheck.ok) return fail(`Endpoint không hợp lệ: ${endpointCheck.error}`, 400, "bad_endpoint");
  try {
    await assertEndpointDnsPublic(endpointCheck.hostname!);
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Endpoint không truy cập được.", 400, "bad_endpoint");
  }

  let credentials = { accessKeyId: "", secretAccessKey: "" };
  if (body?.accessKeyId && body?.secretAccessKey) {
    credentials = { accessKeyId: body.accessKeyId, secretAccessKey: body.secretAccessKey };
  } else {
    credentials = await resolveCredentialsFromRow(provider.id);
  }

  try {
    const res = await testProviderConfig({
      providerType: provider.providerType,
      bucket: body?.bucket ?? provider.bucket,
      endpoint: endpointCheck.url!,
      region: body?.region ?? provider.region,
      credentials,
    });
    return ok({ ok: true, bucketExists: res.bucketExists, checkedAt: new Date().toISOString() });
  } catch (err) {
    const code = (err as { code?: string }).code ?? "UNKNOWN";
    const status = code === "AUTH_FAILED" ? 401 : code === "BUCKET_NOT_FOUND" ? 404 : 502;
    return ok(
      {
        ok: false,
        errorCode: code,
        message: err instanceof Error ? err.message : "Test kết nối thất bại.",
        checkedAt: new Date().toISOString(),
      },
      { status }
    );
  }
});
