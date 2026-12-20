// GET /api/video/series — danh sach bo phim (public trong app: chi published neu khong phai admin)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseBody, parseQuery, requireUser, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { videoSeriesCreateSchema } from "@/schemas/video";
import { listSeries, createSeries } from "@/services/video-service";
import { isAdminAccount } from "@/services/profile-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const listQuerySchema = z.object({
  search: z.string().max(200).optional(),
  genre: z.string().max(60).optional(),
  status: z.enum(["ONGOING", "COMPLETED", "HIATUS", "DROPPED"]).optional(),
  sort: z.enum(["updatedAt", "createdAt", "title", "year"]).optional(),
  all: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(60).default(24),
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  const q = parseQuery(req, listQuerySchema);
  const admin = await isAdminAccount(user);
  const result = await listSeries({
    user,
    search: q.search,
    genre: q.genre,
    status: q.status,
    sort: q.sort,
    page: q.page,
    pageSize: q.pageSize,
    includeUnpublished: Boolean(q.all && admin),
  });
  return ok(result);
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

export const POST = withErrorHandling(async (req: NextRequest) => {
  await requireAdminMutation(req);
  const input = await parseBody(req, videoSeriesCreateSchema);
  const created = await createSeries(input);
  return ok(created, { status: 201 });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
