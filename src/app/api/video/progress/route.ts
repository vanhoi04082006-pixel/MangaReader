// PUT /api/video/progress — luu tien do xem (client throttle ~10s + khi pause/dung)
import { NextRequest, NextResponse } from "next/server";
import { ok, assertSameOrigin, requireUser, parseBody, withErrorHandling } from "@/lib/api";
import { videoProgressSchema } from "@/schemas/video";
import { upsertWatchProgress } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PUT = withErrorHandling(async (req: NextRequest) => {
  assertSameOrigin(req);
  const user = await requireUser(req);
  const input = await parseBody(req, videoProgressSchema);
  return ok(await upsertWatchProgress(user.id, input));
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
