// GET /api/video/history — lich su xem (phan trang)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseQuery, requireUser, withErrorHandling } from "@/lib/api";
import { listWatchHistory } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const qSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(60).default(20),
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  const q = parseQuery(req, qSchema);
  return ok(await listWatchHistory(user.id, q.page, q.pageSize));
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
