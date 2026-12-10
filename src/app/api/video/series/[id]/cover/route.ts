// POST /api/video/series/:id/cover — finalize anh bia bo phim (destructive: thay bia cu se xoa bia cu)
import { NextRequest } from "next/server";
import { ok, parseBody, requireAdminDestructive, withErrorHandling } from "@/lib/api";
import { videoCoverFinalizeSchema } from "@/schemas/video";
import { finalizeVideoCover } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminDestructive(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, videoCoverFinalizeSchema);
  return ok(await finalizeVideoCover(id, input));
});
