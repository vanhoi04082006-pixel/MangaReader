// GET/POST /api/video/genres
import { NextRequest, NextResponse } from "next/server";
import { ok, parseBody, requireUser, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { videoGenreCreateSchema } from "@/schemas/video";
import { listVideoGenres, createVideoGenre } from "@/services/video-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireUser(req);
  return ok({ items: await listVideoGenres() });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

export const POST = withErrorHandling(async (req: NextRequest) => {
  await requireAdminMutation(req);
  const input = await parseBody(req, videoGenreCreateSchema);
  return ok(await createVideoGenre(input.name), { status: 201 });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
