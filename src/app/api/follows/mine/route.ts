// GET /api/follows/mine — danh sach bo truyen/phim dang theo doi cua toi
import { NextRequest, NextResponse } from "next/server";
import { ok, requireUser, withErrorHandling } from "@/lib/api";
import { listMyFollows } from "@/services/community-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  return ok({ items: await listMyFollows(user.id) });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
