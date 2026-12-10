// POST /api/video/import/batches — tao batch + episodes (draft) tu preview da xac nhan
// GET /api/video/import/batches?seriesId= — danh sach batch (admin)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseBody, parseQuery, requireAdmin, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { videoImportBatchCreateSchema } from "@/schemas/video";
import { createImportBatch, listBatches } from "@/services/video-service";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withErrorHandling(async (req: NextRequest) => {
  const user = await requireAdminMutation(req);
  const rl = await hitRateLimit(`video-import:${user.id}`, RATE_LIMITS.write.limit, RATE_LIMITS.write.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều thao tác import, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }
  const input = await parseBody(req, videoImportBatchCreateSchema);
  const result = await createImportBatch(input.seriesId, input.profile, input.items, user.id);
  return ok(result, { status: 201 });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

const listQuery = z.object({ seriesId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(20) });

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireAdmin(req);
  const q = parseQuery(req, listQuery);
  return ok({ items: await listBatches(q.seriesId, q.limit) });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
