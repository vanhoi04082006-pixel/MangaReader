// GET /api/video/episodes/:id/playback — presigned URL phat + metadata + prev/next + resume
import { NextRequest } from "next/server";
import { ok, requireUser, withErrorHandling } from "@/lib/api";
import { getPlayback } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  return ok(await getPlayback(id, user.id));
});
