// GET/PATCH/DELETE /api/video/episodes/:id
import { NextRequest, NextResponse } from "next/server";
import { ok, fail, parseBody, requireUser, requireAdminMutation, requireAdminDestructive, withErrorHandling } from "@/lib/api";
import { videoEpisodeUpdateSchema } from "@/schemas/video";
import { getSeries, updateEpisode, deleteEpisode } from "@/services/video-service";
import { isAdminAccount } from "@/services/profile-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  // Lay qua series de dung chung logic publishedOnly + thumbnails da ky
  const { supabase } = await import("@/lib/supabase");
  const { data: ep } = await supabase.from("video_episodes").select("series_id").eq("id", id).maybeSingle();
  if (!ep) return fail("Không tìm thấy tập phim.", 404, "not_found");
  const series = await getSeries(ep.series_id, { publishedOnly: !(await isAdminAccount(user)) });
  const found = series?.episodes.find((e) => e.id === id);
  if (!found) return fail("Không tìm thấy tập phim.", 404, "not_found");
  return ok(found);
});

export const PATCH = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminMutation(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, videoEpisodeUpdateSchema);
  return ok(await updateEpisode(id, input));
});

export const DELETE = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminDestructive(req);
  const { id } = await ctx.params;
  return ok(await deleteEpisode(id));
});
