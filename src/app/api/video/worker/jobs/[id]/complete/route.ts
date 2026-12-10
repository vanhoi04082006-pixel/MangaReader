// POST /api/video/worker/jobs/:id/complete — xac minh output, luu nguon phat, danh dau READY
import { NextRequest } from "next/server";
import { ok, parseBody, withErrorHandling } from "@/lib/api";
import { workerCompleteSchema } from "@/schemas/video";
import { assertWorkerToken, completeJob } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  assertWorkerToken(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, workerCompleteSchema);
  return ok(await completeJob(id, input.workerId, input));
});
