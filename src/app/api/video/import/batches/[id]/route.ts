// GET /api/video/import/batches/:id — chi tiet batch + items + jobs
import { NextRequest } from "next/server";
import { ok, requireAdmin, withErrorHandling } from "@/lib/api";
import { getBatch } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdmin(req);
  const { id } = await ctx.params;
  return ok(await getBatch(id));
});
