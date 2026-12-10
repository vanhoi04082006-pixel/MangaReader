// GET /api/video/jobs — hang doi xu ly (admin)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseQuery, requireAdmin, withErrorHandling } from "@/lib/api";
import { listJobs } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const qSchema = z.object({
  status: z.string().max(30).optional(),
  seriesId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireAdmin(req);
  const q = parseQuery(req, qSchema);
  return ok({ items: await listJobs({ status: q.status, seriesId: q.seriesId, limit: q.limit }) });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
