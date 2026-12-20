// GET/PUT /api/ratings — danh gia sao (1-5) cho truyen/phim
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseBody, parseQuery, requireUser, withErrorHandling, assertSameOrigin } from "@/lib/api";
import { RATING_TARGET_TYPES, getRatingSummary, setRating } from "@/services/community-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const targetQuerySchema = z.object({
  targetType: z.enum(RATING_TARGET_TYPES),
  targetId: z.uuid(),
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  const q = parseQuery(req, targetQuerySchema);
  return ok(await getRatingSummary(q.targetType, q.targetId, user.id));
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

const rateSchema = targetQuerySchema.extend({
  score: z.number().int().min(1).max(5),
});

export const PUT = withErrorHandling(async (req: NextRequest) => {
  assertSameOrigin(req);
  const user = await requireUser(req);
  const input = await parseBody(req, rateSchema);
  return ok(await setRating({ userId: user.id, ...input }));
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
