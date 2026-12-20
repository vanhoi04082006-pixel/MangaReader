// GET/POST /api/video/series/:id/episodes
import { NextRequest, NextResponse } from "next/server";
import { ok, parseBody, requireUser, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { videoEpisodeCreateSchema } from "@/schemas/video";
import { getSeries, createEpisode } from "@/services/video-service";
import { isAdminAccount } from "@/services/profile-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const series = await getSeries(id, { publishedOnly: !(await isAdminAccount(user)) });
  return ok({ items: series?.episodes ?? [] });
});

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminMutation(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, videoEpisodeCreateSchema);
  const row = await createEpisode(id, input);
  return ok(row, { status: 201 });
});
