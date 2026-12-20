// GET/POST /api/comments — binh luan theo noi dung (truyen/phim/tap/chuong)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseBody, parseQuery, requireUser, withErrorHandling, assertSameOrigin } from "@/lib/api";
import { COMMENT_TARGET_TYPES, listComments, addComment } from "@/services/community-service";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const listQuerySchema = z.object({
  targetType: z.enum(COMMENT_TARGET_TYPES),
  targetId: z.uuid(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireUser(req);
  const q = parseQuery(req, listQuerySchema);
  return ok(await listComments(q));
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

const createSchema = z.object({
  targetType: z.enum(COMMENT_TARGET_TYPES),
  targetId: z.uuid(),
  content: z.string().trim().min(1, "Bình luận không được để trống").max(2000, "Bình luận tối đa 2000 ký tự"),
});

export const POST = withErrorHandling(async (req: NextRequest) => {
  assertSameOrigin(req);
  const user = await requireUser(req);
  const rl = await hitRateLimit(`comment:${user.id}`, RATE_LIMITS.write.limit, RATE_LIMITS.write.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Bạn bình luận quá nhanh, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }
  const input = await parseBody(req, createSchema);
  return ok(await addComment({ userId: user.id, ...input }), { status: 201 });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
