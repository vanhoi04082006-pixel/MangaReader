// GET /api/mangas/:id/read-chapter-ids — danh sách ID chương ĐÃ ĐỌC
// của truyện này (theo user hiện tại).
//
// Endpoint riêng cho badge "Đã đọc" ở chi tiết truyện: trước đây view
// lấy từ /api/history?page=1&pageSize=100 (cap 100 mục lịch sử) →
// truyện đọc nhiều chương hơn thì các chương cũ bị MẤT dấu đã đọc.
// Truy vấn trực tiếp theo (user_id, manga_id), không cap số lượng.
import { NextRequest, NextResponse } from "next/server";
import { ok, requireUser, withErrorHandling } from "@/lib/api";
import { listReadChapterIds } from "@/services/progress-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling<Ctx>(async (req: NextRequest, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const chapterIds = await listReadChapterIds(user.id, id);
  return ok({ chapterIds });
});
