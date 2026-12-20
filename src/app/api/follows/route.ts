// GET/POST /api/follows — trang thai theo doi + bat/tat theo doi
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseBody, parseQuery, requireUser, withErrorHandling, assertSameOrigin } from "@/lib/api";
import { FOLLOW_TARGET_TYPES, getFollowState, toggleFollow } from "@/services/community-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const targetSchema = z.object({
  targetType: z.enum(FOLLOW_TARGET_TYPES),
  targetId: z.uuid(),
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  const q = parseQuery(req, targetSchema);
  return ok(await getFollowState(user.id, q.targetType, q.targetId));
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

export const POST = withErrorHandling(async (req: NextRequest) => {
  assertSameOrigin(req);
  const user = await requireUser(req);
  const input = await parseBody(req, targetSchema);
  return ok(await toggleFollow(user.id, input.targetType, input.targetId));
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
