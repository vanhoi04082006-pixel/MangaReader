// GET/PATCH/DELETE /api/video/series/:id
import { NextRequest, NextResponse } from "next/server";
import {
  ok, fail, parseBody, requireUser, requireAdminMutation, requireAdminDestructive,
  withErrorHandling,
} from "@/lib/api";
import { videoSeriesUpdateSchema } from "@/schemas/video";
import { getSeries, updateSeries, deleteSeries } from "@/services/video-service";
import { isAdminAccount } from "@/services/profile-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const series = await getSeries(id, { publishedOnly: !(await isAdminAccount(user)) });
  if (!series) return fail("Không tìm thấy bộ phim.", 404, "not_found");
  return ok(series);
});

export const PATCH = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminMutation(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, videoSeriesUpdateSchema);
  return ok(await updateSeries(id, input));
});

export const DELETE = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminDestructive(req);
  const { id } = await ctx.params;
  return ok(await deleteSeries(id));
});
