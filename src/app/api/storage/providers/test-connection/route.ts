// POST /api/storage/providers/test-connection — kiem tra ket noi bang credentials
// tho tu form THEM KHO (chua luu DB). Khong bao gio log/ghi credentials.
import { NextRequest, NextResponse } from "next/server";
import { ok, fail, parseBody, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { storageTestConnectionSchema } from "@/schemas/storage";
import {
  assertEndpointDnsPublic,
  validateStorageEndpoint,
} from "@/lib/storage/endpoint";
import { testProviderConfig } from "@/lib/storage/manager";
import { StorageProviderError } from "@/lib/storage/types";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withErrorHandling(async (req: NextRequest) => {
  const user = await requireAdminMutation(req);
  const rl = await hitRateLimit(`storage-test:${user.id}`, RATE_LIMITS.storageTest.limit, RATE_LIMITS.storageTest.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều lần test kết nối, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }

  const input = await parseBody(req, storageTestConnectionSchema);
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

  try {
    const res = await testProviderConfig({
      providerType: input.providerType,
      bucket: input.bucket,
      endpoint: endpointCheck.url!,
      region,
      credentials: {
        accessKeyId: input.accessKeyId,
        secretAccessKey: input.secretAccessKey,
      },
    });
    return ok({ ok: true, bucketExists: res.bucketExists, checkedAt: new Date().toISOString() });
  } catch (err) {
    if (err instanceof StorageProviderError) {
      const status = err.code === "AUTH_FAILED" ? 401 : err.code === "BUCKET_NOT_FOUND" ? 404 : 502;
      return ok({ ok: false, errorCode: err.code, message: err.message, checkedAt: new Date().toISOString() }, { status });
    }
    throw err;
  }
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
