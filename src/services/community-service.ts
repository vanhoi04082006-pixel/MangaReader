// =============================================================
// Community service: binh luan + danh gia sao (dung chung
// truyen/phim). Supabase REST (service role) nhu cac service khac.
// =============================================================

import { supabase } from "@/lib/supabase";
import { ApiError } from "@/lib/api";

export const COMMENT_TARGET_TYPES = ["manga", "chapter", "video_series", "video_episode"] as const;
export const RATING_TARGET_TYPES = ["manga", "video_series"] as const;
export type CommentTargetType = (typeof COMMENT_TARGET_TYPES)[number];
export type RatingTargetType = (typeof RATING_TARGET_TYPES)[number];

const TARGET_TABLE: Record<CommentTargetType, string> = {
  manga: "mangas",
  chapter: "chapters",
  video_series: "video_series",
  video_episode: "video_episodes",
};

/** Dam bao noi dung duoc binh luan/danh gia thuc su ton tai (khong nhan id tuy tien). */
async function assertTargetExists(targetType: CommentTargetType, targetId: string): Promise<void> {
  const table = TARGET_TABLE[targetType];
  if (!table) throw new ApiError("Loại nội dung không hợp lệ.", 400, "invalid_target");
  const { data } = await supabase.from(table).select("id").eq("id", targetId).maybeSingle();
  if (!data) throw new ApiError("Không tìm thấy nội dung.", 404, "not_found");
}

// ---------------- Binh luan -------------------------------------

export interface CommentRow {
  id: string;
  userId: string;
  content: string;
  authorName: string;
  createdAt: string;
}

export async function listComments(params: {
  targetType: CommentTargetType;
  targetId: string;
  page: number;
  pageSize: number;
}): Promise<{ items: CommentRow[]; total: number; page: number; pageSize: number }> {
  const from = (params.page - 1) * params.pageSize;
  const { data, count, error } = await supabase
    .from("comments")
    .select("id, user_id, content, created_at, author:profiles(email, display_name)", { count: "exact" })
    .eq("target_type", params.targetType)
    .eq("target_id", params.targetId)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false })
    .range(from, from + params.pageSize - 1);
  if (error) throw new ApiError(`Lấy bình luận thất bại: ${error.message}`, 500);

  const items = ((data ?? []) as any[]).map((c) => {
    const profile = Array.isArray(c.author) ? c.author[0] : c.author;
    const email: string = profile?.email ?? "";
    return {
      id: c.id,
      userId: c.user_id,
      content: c.content,
      authorName: profile?.display_name?.trim() || email.split("@")[0] || "Ẩn danh",
      createdAt: c.created_at,
    };
  });
  return { items, total: count ?? 0, page: params.page, pageSize: params.pageSize };
}

export async function addComment(params: {
  userId: string;
  targetType: CommentTargetType;
  targetId: string;
  content: string;
}): Promise<{ id: string }> {
  await assertTargetExists(params.targetType, params.targetId);
  const { data, error } = await supabase
    .from("comments")
    .insert({
      user_id: params.userId,
      target_type: params.targetType,
      target_id: params.targetId,
      content: params.content,
    })
    .select("id")
    .single();
  if (error) throw new ApiError(`Gửi bình luận thất bại: ${error.message}`, 500);
  return { id: (data as { id: string }).id };
}

/** Xoa mem: chu binh luan hoac admin. */
export async function deleteComment(id: string, viewer: { id: string; isAdmin: boolean }): Promise<void> {
  const { data: row } = await supabase.from("comments").select("id, user_id, is_deleted").eq("id", id).maybeSingle();
  if (!row || (row as any).is_deleted) throw new ApiError("Không tìm thấy bình luận.", 404, "not_found");
  if ((row as any).user_id !== viewer.id && !viewer.isAdmin) {
    throw new ApiError("Bạn không có quyền xóa bình luận này.", 403, "forbidden");
  }
  const { error } = await supabase
    .from("comments")
    .update({ is_deleted: true, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new ApiError(`Xóa bình luận thất bại: ${error.message}`, 500);
}

// ---------------- Danh gia sao ----------------------------------

export interface RatingSummary {
  average: number;
  count: number;
  mine: number | null;
}

export async function getRatingSummary(
  targetType: RatingTargetType,
  targetId: string,
  userId: string
): Promise<RatingSummary> {
  const { data, error } = await supabase
    .from("ratings")
    .select("user_id, score")
    .eq("target_type", targetType)
    .eq("target_id", targetId);
  if (error) throw new ApiError(`Lấy đánh giá thất bại: ${error.message}`, 500);
  const rows = (data ?? []) as Array<{ user_id: string; score: number }>;
  const count = rows.length;
  const sum = rows.reduce((acc, r) => acc + Number(r.score), 0);
  const mine = rows.find((r) => r.user_id === userId);
  return { average: count > 0 ? sum / count : 0, count, mine: mine ? Number(mine.score) : null };
}

export async function setRating(params: {
  userId: string;
  targetType: RatingTargetType;
  targetId: string;
  score: number;
}): Promise<RatingSummary> {
  await assertTargetExists(params.targetType as CommentTargetType, params.targetId);
  const { error } = await supabase.from("ratings").upsert(
    {
      user_id: params.userId,
      target_type: params.targetType,
      target_id: params.targetId,
      score: params.score,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,target_type,target_id" }
  );
  if (error) throw new ApiError(`Gửi đánh giá thất bại: ${error.message}`, 500);
  return getRatingSummary(params.targetType, params.targetId, params.userId);
}

// ---------------- Theo doi + thong bao -------------------------

export const FOLLOW_TARGET_TYPES = ["manga", "video_series"] as const;
export type FollowTargetType = (typeof FOLLOW_TARGET_TYPES)[number];

export async function getFollowState(
  userId: string,
  targetType: FollowTargetType,
  targetId: string
): Promise<{ following: boolean; count: number }> {
  const [mine, all] = await Promise.all([
    supabase.from("follows").select("user_id").eq("user_id", userId).eq("target_type", targetType).eq("target_id", targetId).maybeSingle(),
    supabase.from("follows").select("*", { count: "exact", head: true }).eq("target_type", targetType).eq("target_id", targetId),
  ]);
  return { following: Boolean(mine.data), count: all.count ?? 0 };
}

/** Bat/tat theo doi; tra ve trang thai sau khi doi. */
export async function toggleFollow(
  userId: string,
  targetType: FollowTargetType,
  targetId: string
): Promise<{ following: boolean }> {
  await assertTargetExists(targetType, targetId);
  const { data } = await supabase
    .from("follows")
    .select("user_id")
    .eq("user_id", userId)
    .eq("target_type", targetType)
    .eq("target_id", targetId)
    .maybeSingle();
  if (data) {
    const { error } = await supabase
      .from("follows")
      .delete()
      .eq("user_id", userId)
      .eq("target_type", targetType)
      .eq("target_id", targetId);
    if (error) throw new ApiError(`Bỏ theo dõi thất bại: ${error.message}`, 500);
    return { following: false };
  }
  const { error } = await supabase.from("follows").insert({ user_id: userId, target_type: targetType, target_id: targetId });
  if (error) throw new ApiError(`Theo dõi thất bại: ${error.message}`, 500);
  return { following: true };
}

export interface FollowedItem {
  targetType: FollowTargetType;
  targetId: string;
  title: string;
}

export async function listMyFollows(userId: string): Promise<FollowedItem[]> {
  const { data, error } = await supabase
    .from("follows")
    .select("target_type, target_id, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw new ApiError(`Lấy danh sách theo dõi thất bại: ${error.message}`, 500);
  const rows = (data ?? []) as Array<{ target_type: FollowTargetType; target_id: string }>;
  const mangaIds = rows.filter((r) => r.target_type === "manga").map((r) => r.target_id);
  const seriesIds = rows.filter((r) => r.target_type === "video_series").map((r) => r.target_id);
  const [mangas, series] = await Promise.all([
    mangaIds.length ? supabase.from("mangas").select("id, title").in("id", mangaIds) : Promise.resolve({ data: [] as any[] }),
    seriesIds.length ? supabase.from("video_series").select("id, title").in("id", seriesIds) : Promise.resolve({ data: [] as any[] }),
  ]);
  const titleMap = new Map<string, string>();
  for (const m of (mangas.data ?? []) as any[]) titleMap.set(`manga:${m.id}`, m.title);
  for (const s of (series.data ?? []) as any[]) titleMap.set(`video_series:${s.id}`, s.title);
  return rows
    .map((r) => ({ targetType: r.target_type, targetId: r.target_id, title: titleMap.get(`${r.target_type}:${r.target_id}`) ?? "" }))
    .filter((r) => r.title);
}

/** Tao thong bao cho tat ca nguoi dang theo doi 1 bo truyen/phim. Best-effort. */
export async function notifyFollowers(
  targetType: FollowTargetType,
  targetId: string,
  payload: { type: string; title: string; body?: string | null; link?: string | null }
): Promise<number> {
  try {
    const { data } = await supabase.from("follows").select("user_id").eq("target_type", targetType).eq("target_id", targetId);
    const userIds = Array.from(new Set(((data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)));
    if (userIds.length === 0) return 0;
    const { error } = await supabase.from("notifications").insert(
      userIds.map((uid) => ({
        user_id: uid,
        type: payload.type,
        title: payload.title,
        body: payload.body ?? null,
        link: payload.link ?? null,
      }))
    );
    if (error) console.error("[community] notify followers failed:", error.message);
    return userIds.length;
  } catch (err) {
    console.error("[community] notify followers error:", err);
    return 0;
  }
}

export interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export async function listNotifications(
  userId: string,
  page: number,
  pageSize: number
): Promise<{ items: NotificationRow[]; total: number; unread: number }> {
  const from = (page - 1) * pageSize;
  const [{ data, count, error }, unreadRes] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, type, title, body, link, read_at, created_at", { count: "exact" })
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1),
    supabase.from("notifications").select("*", { count: "exact", head: true }).eq("user_id", userId).is("read_at", null),
  ]);
  if (error) throw new ApiError(`Lấy thông báo thất bại: ${error.message}`, 500);
  return {
    items: ((data ?? []) as any[]).map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link,
      readAt: n.read_at,
      createdAt: n.created_at,
    })),
    total: count ?? 0,
    unread: unreadRes.count ?? 0,
  };
}

export async function markNotificationsRead(userId: string, ids?: string[]): Promise<void> {
  let q = supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("read_at", null);
  if (ids && ids.length > 0) q = q.in("id", ids);
  const { error } = await q;
  if (error) throw new ApiError(`Cập nhật thông báo thất bại: ${error.message}`, 500);
}
