// GET /api/video/favorites
import { NextRequest, NextResponse } from "next/server";
import { ok, requireUser, withErrorHandling } from "@/lib/api";
import { listVideoFavorites } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  return ok({ items: await listVideoFavorites(user.id) });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
