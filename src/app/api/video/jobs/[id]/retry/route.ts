// POST /api/video/jobs/:id/retry — chay lai job FAILED/CANCELLED (admin)
import { NextRequest } from "next/server";
import { ok, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { retryJob } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminMutation(req);
  const { id } = await ctx.params;
  return ok(await retryJob(id));
});
