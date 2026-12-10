// DELETE /api/video/genres/:id (409 neu dang duoc dung)
import { NextRequest } from "next/server";
import { ok, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { deleteVideoGenre } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminMutation(req);
  const { id } = await ctx.params;
  return ok(await deleteVideoGenre(id));
});
