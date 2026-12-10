// POST /api/storage/providers/:id/sync — dong bo dung luong tu DB;
// scanBucket=true: quet them bucket de doi chieu (ton request, chi chay tay)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, fail, parseBody, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { syncProviderUsage } from "@/lib/storage/manager";
import { getProviderByIdOrCode } from "@/lib/storage/registry";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({ scanBucket: z.boolean().default(false) }).optional().nullable();

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireAdminMutation(req);
  const rl = await hitRateLimit(`storage-admin:${user.id}`, RATE_LIMITS.storageAdmin.limit, RATE_LIMITS.storageAdmin.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều thao tác đồng bộ, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }

  const { id } = await ctx.params;
  const provider = await getProviderByIdOrCode(id);
  if (!provider) return fail("Không tìm thấy kho lưu trữ.", 404, "not_found");

  const body = await parseBody(req, bodySchema).catch(() => null);
  const result = await syncProviderUsage(provider.id, {
    scanBucket: Boolean(body?.scanBucket),
    actor: user.id,
  });
  return ok({ ...result, syncedAt: new Date().toISOString() });
});
