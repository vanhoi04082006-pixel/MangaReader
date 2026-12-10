// GET /api/video/continue — dang xem do (progress 2%..95%)
import { NextRequest, NextResponse } from "next/server";
import { ok, requireUser, withErrorHandling } from "@/lib/api";
import { listContinueWatching } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  return ok({ items: await listContinueWatching(user.id) });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
