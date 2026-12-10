// POST /api/video/worker/presign — cap URL upload cho output da nen / thumbnail (worker token)
import { NextRequest, NextResponse } from "next/server";
import { ok, parseBody, withErrorHandling } from "@/lib/api";
import { workerPresignSchema } from "@/schemas/video";
import { assertWorkerToken, createWorkerUpload } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withErrorHandling(async (req: NextRequest) => {
  assertWorkerToken(req);
  const input = await parseBody(req, workerPresignSchema);
  const result = await createWorkerUpload(input.jobId, input.workerId, input.kind, input.fileName, input.mimeType, input.fileSize);
  return ok(result);
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
