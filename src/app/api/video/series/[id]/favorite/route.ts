// POST /api/video/series/:id/favorite — bat/tat yeu thich (user + CSRF)
import { NextRequest } from "next/server";
import { ok, assertSameOrigin, requireUser, withErrorHandling } from "@/lib/api";
import { toggleVideoFavorite } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  assertSameOrigin(req);
  const user = await requireUser(req);
  const { id } = await ctx.params;
  return ok(await toggleVideoFavorite(user.id, id));
});
