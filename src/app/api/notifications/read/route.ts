// POST /api/notifications/read — danh dau da doc (tat ca hoac theo ids)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseBody, requireUser, withErrorHandling, assertSameOrigin } from "@/lib/api";
import { markNotificationsRead } from "@/services/community-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ ids: z.array(z.uuid()).max(100).optional() });

export const POST = withErrorHandling(async (req: NextRequest) => {
  assertSameOrigin(req);
  const user = await requireUser(req);
  const { ids } = await parseBody(req, bodySchema);
  await markNotificationsRead(user.id, ids);
  return ok({ read: true });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
