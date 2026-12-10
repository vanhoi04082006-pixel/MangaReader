// POST /api/video/worker/jobs/:id/fail — bao loi (server tu dong requeue toi da 3 lan)
import { NextRequest } from "next/server";
import { ok, parseBody, withErrorHandling } from "@/lib/api";
import { workerFailSchema } from "@/schemas/video";
import { assertWorkerToken, failJob } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  assertWorkerToken(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, workerFailSchema);
  return ok(await failJob(id, input.workerId, input.error));
});
