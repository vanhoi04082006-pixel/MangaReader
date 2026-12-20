// GET /api/notifications — thong bao trong app cua toi (moi nhat truoc)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseQuery, requireUser, withErrorHandling } from "@/lib/api";
import { listNotifications } from "@/services/community-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  const q = parseQuery(req, querySchema);
  return ok(await listNotifications(user.id, q.page, q.pageSize));
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
