// POST /api/video/jobs/:id/cancel — huy job (worker tu dung khi nhan cancelled o lan progress ke)
import { NextRequest } from "next/server";
import { ok, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { cancelJob } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminMutation(req);
  const { id } = await ctx.params;
  return ok(await cancelJob(id));
});
