// POST /api/video/import/items/:id/uploaded — xac minh staging upload, tao job QUEUED
import { NextRequest } from "next/server";
import { ok, parseBody, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { videoItemUploadedSchema } from "@/schemas/video";
import { markItemUploaded } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminMutation(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, videoItemUploadedSchema);
  return ok(await markItemUploaded(id, input));
});
