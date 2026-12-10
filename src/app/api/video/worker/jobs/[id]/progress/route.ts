// POST /api/video/worker/jobs/:id/progress — bao tien do (kem trang thai hien tai de worker tu huy khi CANCELLED)
import { NextRequest } from "next/server";
import { ok, parseBody, withErrorHandling } from "@/lib/api";
import { z } from "zod";
import { assertWorkerToken, jobProgress } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  workerId: z.string().trim().min(1).max(100),
  stage: z.enum(["ANALYZING", "ENCODING", "VALIDATING", "UPLOADING", "VERIFYING"]).optional(),
  progressPct: z.number().int().min(0).max(100).optional(),
});

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  assertWorkerToken(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, bodySchema);
  return ok(await jobProgress(id, input.workerId, input.stage, input.progressPct));
});
