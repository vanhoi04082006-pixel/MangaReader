// POST /api/video/worker/jobs/claim — worker nhan 1 job QUEUED (token rieng, khong session)
import { NextRequest, NextResponse } from "next/server";
import { ok, parseBody, withErrorHandling } from "@/lib/api";
import { workerClaimSchema } from "@/schemas/video";
import { assertWorkerToken, claimJob } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withErrorHandling(async (req: NextRequest) => {
  assertWorkerToken(req);
  const input = await parseBody(req, workerClaimSchema);
  const claimed = await claimJob(input.workerId);
  return ok(claimed ?? { job: null });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
