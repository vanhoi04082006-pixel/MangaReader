// POST /api/video/episodes/:id/thumbnail — finalize thumbnail tap (destructive)
import { NextRequest } from "next/server";
import { ok, parseBody, requireAdminDestructive, withErrorHandling } from "@/lib/api";
import { videoCoverFinalizeSchema } from "@/schemas/video";
import { finalizeEpisodeThumbnail } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminDestructive(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, videoCoverFinalizeSchema);
  return ok(await finalizeEpisodeThumbnail(id, input));
});
