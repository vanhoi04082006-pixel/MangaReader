// =============================================================
// Cinema service: VideoSeries / Episodes / Sources CRUD,
// import batches, worker jobs, favorites, watch progress/history,
// playback signing. Supabase REST (service role) nhu cac service khac.
// =============================================================

import { supabase } from "@/lib/supabase";
import { ApiError } from "@/lib/api";
import { mediaCacheUrl } from "@/lib/media-cache";
import { notifyFollowers } from "@/services/community-service";
import {
  confirmFinalizedObjects,
  headForKey,
  presignGetManyForKeys,
  acquireUploadSlot,
  presignPutFor,
  invalidateUsageCache,
} from "@/lib/storage/manager";
import { getDbModeStatus, getVideoColumnsStatus } from "@/lib/storage/registry";
import {
  safeDeleteObjects,
  removeMetadataIfDeleted,
  markDeletePending,
} from "@/services/storage-service";
import { ensureProfile } from "@/services/profile-service";
import { chunkedSelectIn, fetchAllRows } from "@/lib/postgrest-chunk";
import { attachCoverUrls } from "@/lib/cover-url";
import { episodeSortOf } from "@/lib/video/filename-parser";
import type {
  VideoSeriesCreateInput,
  VideoSeriesUpdateInput,
  VideoEpisodeCreateInput,
  VideoEpisodeUpdateInput,
} from "@/schemas/video";
import type { SessionUser } from "@/lib/session";

// ---------------- Helpers ----------------------------------------

export function slugifySeriesTitle(title: string): string {
  const slug = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
  return slug || "series";
}

async function uniqueSlug(base: string, excludeId?: string): Promise<string> {
  let slug = base;
  for (let k = 2; k <= 50; k++) {
    const { data } = await supabase.from("video_series").select("id").eq("slug", slug).maybeSingle();
    if (!data || data.id === excludeId) return slug;
    slug = `${base.slice(0, 92)}-${k}`;
  }
  return `${base}-${Date.now()}`;
}

async function ensureVideoGenres(names: string[]): Promise<string[]> {
  const wanted = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  if (wanted.length === 0) return [];
  const { data: existing } = await supabase.from("video_genres").select("id, name");
  const byLower = new Map<string, string>();
  for (const g of existing ?? []) byLower.set(String(g.name).toLowerCase(), g.id);
  const missing = wanted.filter((n) => !byLower.has(n.toLowerCase()));
  if (missing.length > 0) {
    const { data: inserted, error } = await supabase
      .from("video_genres")
      .insert(missing.map((name) => ({ name })))
      .select("id, name");
    if (error) throw new ApiError(`Tạo thể loại thất bại: ${error.message}`, 500);
    for (const g of inserted ?? []) byLower.set(String(g.name).toLowerCase(), g.id);
  }
  return wanted.map((n) => byLower.get(n.toLowerCase())!).filter(Boolean);
}

async function seriesGenreNames(seriesIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (seriesIds.length === 0) return out;
  for (const id of seriesIds) out.set(id, []);
  const rows = await chunkedSelectIn<any>(
    "video_series_genres",
    "series_id",
    seriesIds,
    "series_id, genre:video_genres(name)",
    "đọc thể loại phim"
  );
  for (const r of rows ?? []) {
    const name = r.genre?.name;
    if (name && out.has(r.series_id)) out.get(r.series_id)!.push(name);
  }
  return out;
}

function seriesDto(row: any, genreNames: string[], episodeCount: number, coverUrl: string | null) {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    alternativeTitles: row.alternative_titles ?? null,
    description: row.description ?? null,
    coverImageKey: row.cover_image_key ?? null,
    coverUrl,
    bannerImageKey: row.banner_image_key ?? null,
    releaseYear: row.release_year ?? null,
    status: row.status,
    isPublished: Boolean(row.is_published),
    genres: genreNames,
    episodeCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function episodeCounts(seriesIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (seriesIds.length === 0) return map;
  const rows = await chunkedSelectIn<any>(
    "video_episodes",
    "series_id",
    seriesIds,
    "series_id",
    "đếm tập phim"
  );
  for (const r of rows ?? []) map.set(r.series_id, (map.get(r.series_id) ?? 0) + 1);
  return map;
}

async function attachCovers<T extends { coverImageKey: string | null }>(items: T[]): Promise<Array<T & { coverUrl: string | null }>> {
  return attachCoverUrls(items);
}

// ---------------- Series CRUD ------------------------------------

export interface ListSeriesParams {
  user: SessionUser;
  search?: string;
  genre?: string;
  status?: string;
  sort?: string;
  page: number;
  pageSize: number;
  includeUnpublished?: boolean;
}

export async function listSeries(params: ListSeriesParams) {
  // Quyen admin da duoc kiem tra o route (theo vai tro tai khoan) truoc khi dat co nay.
  const canSeeAll = Boolean(params.includeUnpublished);

  // Genre filter -> series ids
  let genreSeriesIds: string[] | null = null;
  if (params.genre) {
    const { data: g } = await supabase.from("video_genres").select("id").ilike("name", params.genre).maybeSingle();
    if (!g) return { items: [], total: 0, page: params.page, pageSize: params.pageSize, totalPages: 1 };
    const { data: links } = await supabase.from("video_series_genres").select("series_id").eq("genre_id", g.id);
    genreSeriesIds = (links ?? []).map((l: any) => l.series_id);
    if (genreSeriesIds.length === 0) return { items: [], total: 0, page: params.page, pageSize: params.pageSize, totalPages: 1 };
  }

  const sortCol =
    params.sort === "title" ? "title" : params.sort === "year" ? "release_year" : params.sort === "createdAt" ? "created_at" : "updated_at";
  let q = supabase.from("video_series").select("*", { count: "exact" });
  if (!canSeeAll) q = q.eq("is_published", true);
  if (params.status) q = q.eq("status", params.status);
  if (params.search) q = q.or(`title.ilike.%${params.search}%,alternative_titles.ilike.%${params.search}%`);
  if (genreSeriesIds) q = q.in("id", genreSeriesIds);
  q = q.order(sortCol, { ascending: params.sort === "title" }).range(
    (params.page - 1) * params.pageSize,
    params.page * params.pageSize - 1
  );
  const { data: rows, count, error } = await q;
  if (error) throw new ApiError(`Lấy danh sách phim thất bại: ${error.message}`, 500);

  const ids = (rows ?? []).map((r: any) => r.id);
  const [genreMap, epCounts] = await Promise.all([seriesGenreNames(ids), episodeCounts(ids)]);
  const withCovers = await attachCovers(
    (rows ?? []).map((r: any) => seriesDto(r, genreMap.get(r.id) ?? [], epCounts.get(r.id) ?? 0, null))
  );
  return {
    items: withCovers,
    total: count ?? 0,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil((count ?? 0) / params.pageSize)),
  };
}

export async function getSeries(id: string, opts: { publishedOnly?: boolean } = {}) {
  const { data: row, error } = await supabase.from("video_series").select("*").eq("id", id).maybeSingle();
  if (error) throw new ApiError(`Lấy bộ phim thất bại: ${error.message}`, 500);
  if (!row) return null;
  if (opts.publishedOnly && !row.is_published) return null;

  const genreMap = await seriesGenreNames([id]);
  let eq = supabase
    .from("video_episodes")
    .select("*")
    .eq("series_id", id)
    .order("season_number", { ascending: true })
    .order("episode_sort", { ascending: true });
  if (opts.publishedOnly) eq = eq.eq("is_published", true);
  const { data: eps } = await eq;

  const thumbKeys = (eps ?? []).map((e: any) => e.thumbnail_key).filter(Boolean) as string[];
  const thumbUrls = thumbKeys.length
    ? (await presignGetManyForKeys(thumbKeys.map((k) => ({ key: k })))).map(mediaCacheUrl)
    : [];
  const thumbMap = new Map(thumbKeys.map((k, i) => [k, thumbUrls[i] ?? null]));

  const [withCover] = await attachCovers([seriesDto(row, genreMap.get(id) ?? [], (eps ?? []).length, null)]);
  return {
    ...withCover,
    episodes: (eps ?? []).map((e: any) => ({
      id: e.id,
      seriesId: e.series_id,
      seriesTitle: (row as any).title ?? null,
      episodeNumber: e.episode_number,
      episodeSort: e.episode_sort,
      seasonNumber: e.season_number,
      title: e.title ?? null,
      thumbnailKey: e.thumbnail_key ?? null,
      thumbnailUrl: e.thumbnail_key ? thumbMap.get(e.thumbnail_key) ?? null : null,
      durationSec: e.duration_sec ?? null,
      description: e.description ?? null,
      processingStatus: e.processing_status,
      isPublished: Boolean(e.is_published),
      createdAt: e.created_at,
      updatedAt: e.updated_at,
    })),
  };
}

export async function createSeries(input: VideoSeriesCreateInput) {
  const slug = await uniqueSlug(slugifySeriesTitle(input.title));
  const { data: row, error } = await supabase
    .from("video_series")
    .insert({
      title: input.title,
      slug,
      alternative_titles: input.alternativeTitles ?? null,
      description: input.description ?? null,
      banner_image_key: input.bannerImageKey ?? null,
      release_year: input.releaseYear ?? null,
      status: input.status,
      is_published: input.isPublished,
    })
    .select()
    .single();
  if (error) throw new ApiError(`Tạo bộ phim thất bại: ${error.message}`, 500);
  const genreIds = await ensureVideoGenres(input.genres ?? []);
  if (genreIds.length) {
    await supabase.from("video_series_genres").insert(genreIds.map((genreId) => ({ series_id: row.id, genre_id: genreId })));
  }
  return getSeries(row.id);
}

export async function updateSeries(id: string, input: VideoSeriesUpdateInput) {
  const { data: existing } = await supabase.from("video_series").select("id, title").eq("id", id).maybeSingle();
  if (!existing) throw new ApiError("Không tìm thấy bộ phim.", 404, "not_found");
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.title !== undefined) {
    patch.title = input.title;
    patch.slug = await uniqueSlug(slugifySeriesTitle(input.title), id);
  }
  if (input.alternativeTitles !== undefined) patch.alternative_titles = input.alternativeTitles;
  if (input.description !== undefined) patch.description = input.description;
  if (input.bannerImageKey !== undefined) patch.banner_image_key = input.bannerImageKey;
  if (input.releaseYear !== undefined) patch.release_year = input.releaseYear;
  if (input.status !== undefined) patch.status = input.status;
  if (input.isPublished !== undefined) patch.is_published = input.isPublished;
  if (Object.keys(patch).length > 1) {
    const { error } = await supabase.from("video_series").update(patch).eq("id", id);
    if (error) throw new ApiError(`Cập nhật bộ phim thất bại: ${error.message}`, 500);
  }
  if (input.genres !== undefined) {
    const genreIds = await ensureVideoGenres(input.genres);
    await supabase.from("video_series_genres").delete().eq("series_id", id);
    if (genreIds.length) {
      await supabase.from("video_series_genres").insert(genreIds.map((genre_id) => ({ series_id: id, genre_id })));
    }
  }
  return getSeries(id);
}

export async function deleteSeries(id: string) {
  const { data: series } = await supabase.from("video_series").select("id, cover_image_key, banner_image_key").eq("id", id).maybeSingle();
  if (!series) throw new ApiError("Không tìm thấy bộ phim.", 404, "not_found");
  const keys = new Set<string>();
  if (series.cover_image_key) keys.add(series.cover_image_key);
  if (series.banner_image_key) keys.add(series.banner_image_key);
  const eps = await fetchAllRows<any>(
    (from, to) => supabase.from("video_episodes").select("id, thumbnail_key").eq("series_id", id).range(from, to),
    "đọc tập phim để xóa bộ"
  );
  for (const e of eps) if (e.thumbnail_key) keys.add(e.thumbnail_key);
  const epIds = eps.map((e: any) => e.id);
  if (epIds.length) {
    const srcs = await chunkedSelectIn<any>("video_sources", "episode_id", epIds, "object_key", "đọc nguồn video để xóa bộ");
    for (const s of srcs ?? []) keys.add(s.object_key);
  }
  const staged = await fetchAllRows<any>(
    (from, to) => supabase.from("storage_objects").select("object_key").eq("video_series_id", id).range(from, to),
    "đọc objects của bộ phim"
  );
  for (const s of staged) keys.add(s.object_key);
  const keyList = [...keys];
  if (keyList.length) await markDeletePending(keyList);
  const { error } = await supabase.from("video_series").delete().eq("id", id);
  if (error) throw new ApiError(`Xóa bộ phim thất bại: ${error.message}`, 500);
  let removed = 0;
  if (keyList.length) {
    const res = await safeDeleteObjects(keyList);
    removed = await removeMetadataIfDeleted(res.removed);
  }
  invalidateUsageCache();
  return { deleted: true, objectsRemoved: removed };
}

// ---------------- Genres -----------------------------------------

export async function listVideoGenres() {
  const { data, error } = await supabase.from("video_genres").select("*").order("name", { ascending: true });
  if (error) throw new ApiError(`Lấy thể loại thất bại: ${error.message}`, 500);
  const { data: links } = await supabase.from("video_series_genres").select("genre_id");
  const counts = new Map<string, number>();
  for (const l of (links ?? []) as Array<{ genre_id: string }>) {
    counts.set(l.genre_id, (counts.get(l.genre_id) ?? 0) + 1);
  }
  return (data ?? []).map((g: any) => ({ ...g, seriesCount: counts.get(g.id) ?? 0 }));
}

export async function createVideoGenre(name: string) {
  const { data, error } = await supabase.from("video_genres").insert({ name }).select().single();
  if (error) {
    if ((error as { code?: string }).code === "23505") throw new ApiError("Thể loại đã tồn tại.", 409, "genre_exists");
    throw new ApiError(`Tạo thể loại thất bại: ${error.message}`, 500);
  }
  return data;
}

export async function deleteVideoGenre(id: string) {
  const { count, error } = await supabase
    .from("video_series_genres")
    .select("*", { count: "exact", head: true })
    .eq("genre_id", id);
  if (error) throw new ApiError(`Kiểm tra thể loại thất bại: ${error.message}`, 500);
  if ((count ?? 0) > 0) {
    throw new ApiError("Thể loại đang được dùng bởi bộ phim — không xóa được.", 409, "genre_in_use");
  }
  const { error: delErr } = await supabase.from("video_genres").delete().eq("id", id);
  if (delErr) throw new ApiError(`Xóa thể loại thất bại: ${delErr.message}`, 500);
  return { deleted: true };
}

// ---------------- Episodes ---------------------------------------

export async function createEpisode(seriesId: string, input: VideoEpisodeCreateInput) {
  const { data: series } = await supabase.from("video_series").select("id, title").eq("id", seriesId).maybeSingle();
  if (!series) throw new ApiError("Không tìm thấy bộ phim.", 404, "not_found");
  const epNum = input.episodeNumber.trim();
  const { data: dup } = await supabase
    .from("video_episodes")
    .select("id")
    .eq("series_id", seriesId)
    .eq("season_number", input.seasonNumber)
    .eq("episode_number", epNum)
    .maybeSingle();
  if (dup) throw new ApiError(`Tập ${epNum} (season ${input.seasonNumber}) đã tồn tại.`, 409, "episode_exists");
  const { data: row, error } = await supabase
    .from("video_episodes")
    .insert({
      series_id: seriesId,
      episode_number: epNum,
      episode_sort: episodeSortOf(epNum),
      season_number: input.seasonNumber,
      title: input.title ?? null,
      description: input.description ?? null,
      is_published: input.isPublished,
      processing_status: "QUEUED",
    })
    .select()
    .single();
  if (error) throw new ApiError(`Tạo tập phim thất bại: ${error.message}`, 500);
  if (row.is_published) {
    await notifyFollowers("video_series", seriesId, {
      type: "new_episode",
      title: `Tập mới: ${(series as any).title} - Tập ${epNum}`,
      link: `/cinema/series/${seriesId}`,
    });
  }
  return row;
}

export async function updateEpisode(id: string, input: VideoEpisodeUpdateInput) {
  const { data: existing } = await supabase.from("video_episodes").select("*").eq("id", id).maybeSingle();
  if (!existing) throw new ApiError("Không tìm thấy tập phim.", 404, "not_found");
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.episodeNumber !== undefined) {
    patch.episode_number = input.episodeNumber.trim();
    patch.episode_sort = episodeSortOf(input.episodeNumber);
  }
  if (input.seasonNumber !== undefined) patch.season_number = input.seasonNumber;
  if (input.title !== undefined) patch.title = input.title;
  if (input.description !== undefined) patch.description = input.description;
  if (input.isPublished !== undefined) patch.is_published = input.isPublished;
  if (input.processingStatus !== undefined) patch.processing_status = input.processingStatus;
  const { error } = await supabase.from("video_episodes").update(patch).eq("id", id);
  if (error) throw new ApiError(`Cập nhật tập thất bại: ${error.message}`, 500);
  const { data: row } = await supabase.from("video_episodes").select("*").eq("id", id).single();
  return row;
}

export async function deleteEpisode(id: string) {
  const { data: ep } = await supabase.from("video_episodes").select("id, thumbnail_key").eq("id", id).maybeSingle();
  if (!ep) throw new ApiError("Không tìm thấy tập phim.", 404, "not_found");
  const keys = new Set<string>();
  if (ep.thumbnail_key) keys.add(ep.thumbnail_key);
  const { data: srcs } = await supabase.from("video_sources").select("object_key").eq("episode_id", id);
  for (const s of srcs ?? []) keys.add(s.object_key);
  const staged = await fetchAllRows<any>(
    (from, to) => supabase.from("storage_objects").select("object_key").eq("video_episode_id", id).range(from, to),
    "đọc objects của tập"
  );
  for (const s of staged) keys.add(s.object_key);
  const keyList = [...keys];
  if (keyList.length) await markDeletePending(keyList);
  const { error } = await supabase.from("video_episodes").delete().eq("id", id);
  if (error) throw new ApiError(`Xóa tập thất bại: ${error.message}`, 500);
  let removed = 0;
  if (keyList.length) {
    const res = await safeDeleteObjects(keyList);
    removed = await removeMetadataIfDeleted(res.removed);
  }
  invalidateUsageCache();
  return { deleted: true, objectsRemoved: removed };
}

// ---------------- Cover / thumbnail finalize ----------------------

async function verifyVideoObject(
  objectKey: string,
  expected: { kind: string; seriesId?: string | null; episodeId?: string | null; fileSize: number; mimeType?: string }
) {
  const hasVideoCols = await getVideoColumnsStatus();
  const dbStatus = await getDbModeStatus();
  const cols = hasVideoCols && dbStatus.providerIdColumn
    ? "object_key, kind, status, file_size, mime_type, storage_provider_id, video_series_id, video_episode_id"
    : hasVideoCols
      ? "object_key, kind, status, file_size, mime_type, video_series_id, video_episode_id"
      : "object_key, kind, status, file_size, mime_type";
  const { data: row } = await (supabase.from("storage_objects") as any).select(cols).eq("object_key", objectKey).maybeSingle();
  if (!row) throw new ApiError("Object chưa được đăng ký qua presign.", 400, "unregistered_key");
  if (row.kind !== expected.kind) throw new ApiError("Object không đúng loại.", 400, "bad_kind");
  if (row.status === "DELETE_PENDING") throw new ApiError("Object đang chờ xóa.", 409, "delete_pending");
  if (expected.seriesId && hasVideoCols && row.video_series_id !== expected.seriesId) {
    throw new ApiError("Object không thuộc bộ phim này.", 403, "bad_owner");
  }
  if (expected.episodeId && hasVideoCols && row.video_episode_id !== expected.episodeId) {
    throw new ApiError("Object không thuộc tập này.", 403, "bad_owner");
  }
  if (Number(row.file_size) !== expected.fileSize) {
    throw new ApiError(`Kích thước đăng ký (${Number(row.file_size)}B) khác gửi lên (${expected.fileSize}B).`, 400, "size_mismatch");
  }
  const head = await headForKey(objectKey, row.storage_provider_id ?? null);
  if (!head) throw new ApiError("Object chưa tồn tại trên kho lưu trữ (upload chưa hoàn tất?).", 400, "storage_missing");
  if (head.contentLength !== expected.fileSize) {
    throw new ApiError(`Kích thước trên kho lưu trữ (${head.contentLength}B) khác khai báo (${expected.fileSize}B).`, 400, "size_mismatch");
  }
  const normalize = (m?: string | null) => (m === "image/jpg" ? "image/jpeg" : m ?? "");
  if (expected.mimeType && normalize(head.contentType) !== normalize(expected.mimeType)) {
    throw new ApiError(`Content-Type trên kho lưu trữ (${head.contentType ?? "?"}) khác khai báo (${expected.mimeType}).`, 400, "mime_mismatch");
  }
  return row as any;
}

async function confirmObjectRow(objectKey: string, wasStatus: string, fileSize: number) {
  const { count, error } = await supabase
    .from("storage_objects")
    .update({ status: "CONFIRMED", confirmed_at: new Date().toISOString() }, { count: "exact" })
    .eq("object_key", objectKey)
    .neq("status", "DELETE_PENDING");
  if (error) throw new ApiError(`Xác nhận object thất bại: ${error.message}`, 500);
  if ((count ?? 0) < 1) throw new ApiError("Object đang chờ xóa hoặc chưa đăng ký.", 409, "finalize_conflict");
  if (wasStatus === "PENDING") {
    await confirmFinalizedObjects([{ key: objectKey, fileSize }]);
  }
}

export async function finalizeVideoCover(seriesId: string, input: { objectKey: string; fileName: string; mimeType: string; fileSize: number }) {
  const { data: series } = await supabase.from("video_series").select("id, cover_image_key").eq("id", seriesId).maybeSingle();
  if (!series) throw new ApiError("Không tìm thấy bộ phim.", 404, "not_found");
  const row = await verifyVideoObject(input.objectKey, {
    kind: "VIDEO_COVER", seriesId, fileSize: input.fileSize, mimeType: input.mimeType,
  });
  await supabase.from("video_series").update({ cover_image_key: input.objectKey, updated_at: new Date().toISOString() }).eq("id", seriesId);
  await confirmObjectRow(input.objectKey, row.status, input.fileSize);
  const oldKey = series.cover_image_key as string | null;
  if (oldKey && oldKey !== input.objectKey) {
    await markDeletePending([oldKey]);
    const res = await safeDeleteObjects([oldKey]);
    await removeMetadataIfDeleted(res.removed).catch(() => undefined);
  }
  return { coverImageKey: input.objectKey };
}

export async function finalizeEpisodeThumbnail(episodeId: string, input: { objectKey: string; fileName: string; mimeType: string; fileSize: number }) {
  const { data: ep } = await supabase.from("video_episodes").select("id, series_id, thumbnail_key").eq("id", episodeId).maybeSingle();
  if (!ep) throw new ApiError("Không tìm thấy tập phim.", 404, "not_found");
  const row = await verifyVideoObject(input.objectKey, {
    kind: "EPISODE_THUMBNAIL", seriesId: ep.series_id, episodeId, fileSize: input.fileSize, mimeType: input.mimeType,
  });
  await supabase.from("video_episodes").update({ thumbnail_key: input.objectKey, updated_at: new Date().toISOString() }).eq("id", episodeId);
  await confirmObjectRow(input.objectKey, row.status, input.fileSize);
  const oldKey = ep.thumbnail_key as string | null;
  if (oldKey && oldKey !== input.objectKey) {
    await markDeletePending([oldKey]);
    const res = await safeDeleteObjects([oldKey]);
    await removeMetadataIfDeleted(res.removed).catch(() => undefined);
  }
  return { thumbnailKey: input.objectKey };
}

// ---------------- Favorites / progress / history ------------------

export async function toggleVideoFavorite(userId: string, seriesId: string) {
  const { data: series } = await supabase.from("video_series").select("id").eq("id", seriesId).maybeSingle();
  if (!series) throw new ApiError("Không tìm thấy bộ phim.", 404, "not_found");
  await ensureProfile({ id: userId, email: "" });
  const { data: existing } = await supabase.from("video_favorites").select("user_id").eq("user_id", userId).eq("series_id", seriesId).maybeSingle();
  if (existing) {
    await supabase.from("video_favorites").delete().eq("user_id", userId).eq("series_id", seriesId);
    return { favorited: false };
  }
  await supabase.from("video_favorites").insert({ user_id: userId, series_id: seriesId });
  return { favorited: true };
}

export async function upsertWatchProgress(userId: string, input: { seriesId: string; episodeId: string; positionSec: number; durationSec: number }) {
  await ensureProfile({ id: userId, email: "" });
  const percent = input.durationSec > 0 ? Math.min(100, Math.max(0, (input.positionSec / input.durationSec) * 100)) : 0;
  const now = new Date().toISOString();
  const { error } = await supabase.from("watch_progress").upsert(
    {
      user_id: userId, series_id: input.seriesId, episode_id: input.episodeId,
      position_sec: input.positionSec, duration_sec: input.durationSec, percent, updated_at: now,
    },
    { onConflict: "user_id,episode_id" }
  );
  if (error) throw new ApiError(`Lưu tiến độ xem thất bại: ${error.message}`, 500);
  await supabase.from("watch_history").upsert(
    { user_id: userId, series_id: input.seriesId, episode_id: input.episodeId, watched_at: now },
    { onConflict: "user_id,episode_id" }
  );
  return { percent };
}

export async function listContinueWatching(userId: string, limit = 12) {
  const { data: rows } = await supabase
    .from("watch_progress")
    .select("*, series:video_series(title, cover_image_key), episode:video_episodes(episode_number, season_number, title, thumbnail_key)")
    .eq("user_id", userId)
    .gt("percent", 2)
    .lt("percent", 95)
    .order("updated_at", { ascending: false })
    .limit(limit);
  const items = rows ?? [];
  const thumbKeys = items.map((r: any) => r.episode?.thumbnail_key).filter(Boolean) as string[];
  const coverKeys = items.map((r: any) => r.series?.cover_image_key).filter(Boolean) as string[];
  const allKeys = [...new Set([...thumbKeys, ...coverKeys])];
  const urls = allKeys.length ? await presignGetManyForKeys(allKeys.map((k) => ({ key: k }))) : [];
  const urlMap = new Map(allKeys.map((k, i) => [k, urls[i] ?? null]));
  return items.map((r: any) => ({
    seriesId: r.series_id,
    episodeId: r.episode_id,
    title: r.series?.title ?? null,
    episodeNumber: r.episode?.episode_number ?? null,
    seasonNumber: r.episode?.season_number ?? null,
    episodeTitle: r.episode?.title ?? null,
    thumbnailUrl: r.episode?.thumbnail_key ? urlMap.get(r.episode.thumbnail_key) ?? null : null,
    coverUrl: r.series?.cover_image_key ? urlMap.get(r.series.cover_image_key) ?? null : null,
    positionSec: Number(r.position_sec ?? 0),
    durationSec: Number(r.duration_sec ?? 0),
    percent: Number(r.percent ?? 0),
    updatedAt: r.updated_at,
  }));
}

export async function listWatchHistory(userId: string, page: number, pageSize: number) {
  const { data: rows, count, error } = await supabase
    .from("watch_history")
    .select("*, series:video_series(title, cover_image_key), episode:video_episodes(episode_number, season_number, title, thumbnail_key, duration_sec)", { count: "exact" })
    .eq("user_id", userId)
    .order("watched_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw new ApiError(`Lấy lịch sử xem thất bại: ${error.message}`, 500);
  const items = rows ?? [];
  const keys = [...new Set(items.map((r: any) => r.episode?.thumbnail_key).filter(Boolean))] as string[];
  const urls = keys.length ? await presignGetManyForKeys(keys.map((k) => ({ key: k }))) : [];
  const urlMap = new Map(keys.map((k, i) => [k, urls[i] ?? null]));
  return {
    items: items.map((r: any) => ({
      id: r.id,
      seriesId: r.series_id,
      episodeId: r.episode_id,
      title: r.series?.title ?? null,
      episodeNumber: r.episode?.episode_number ?? null,
      episodeTitle: r.episode?.title ?? null,
      thumbnailUrl: r.episode?.thumbnail_key ? urlMap.get(r.episode.thumbnail_key) ?? null : null,
      coverImageKey: r.series?.cover_image_key ?? null,
      durationSec: r.episode?.duration_sec ?? null,
      watchedAt: r.watched_at,
    })),
    total: count ?? 0,
    page,
    pageSize,
  };
}

export async function listVideoFavorites(userId: string) {
  const { data: rows } = await supabase
    .from("video_favorites")
    .select("created_at, series:video_series(*)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  const seriesRows = (rows ?? []).map((r: any) => r.series).filter(Boolean);
  const ids = seriesRows.map((s: any) => s.id);
  const [genreMap, epCounts] = await Promise.all([seriesGenreNames(ids), episodeCounts(ids)]);
  return attachCovers(seriesRows.map((r: any) => seriesDto(r, genreMap.get(r.id) ?? [], epCounts.get(r.id) ?? 0, null)));
}

// ---------------- Playback ----------------------------------------

export async function getPlayback(episodeId: string, userId: string) {
  const { data: ep } = await supabase.from("video_episodes").select("*").eq("id", episodeId).maybeSingle();
  if (!ep) throw new ApiError("Không tìm thấy tập phim.", 404, "not_found");

  // Cac truy van doc lap sau khi co ep -> chay song song (giam do tre tich luy)
  const [seriesRes, sourcesRes, siblingsRes, progressRes] = await Promise.all([
    supabase.from("video_series").select("*").eq("id", ep.series_id).maybeSingle(),
    supabase
      .from("video_sources")
      .select("*")
      .eq("episode_id", episodeId)
      .eq("processing_status", "READY")
      .order("is_playback_primary", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("video_episodes")
      .select("id, season_number, episode_sort")
      .eq("series_id", ep.series_id)
      .eq("is_published", true)
      .order("season_number", { ascending: true })
      .order("episode_sort", { ascending: true }),
    supabase
      .from("watch_progress")
      .select("position_sec, percent")
      .eq("user_id", userId)
      .eq("episode_id", episodeId)
      .maybeSingle(),
  ]);
  const series = seriesRes.data;
  if (series?.is_published && !ep.is_published) throw new ApiError("Tập chưa được xuất bản.", 404, "not_found");

  const sources = sourcesRes.data;
  const primary = (sources ?? [])[0];
  if (!primary) throw new ApiError("Tập chưa có nguồn phát sẵn sàng.", 404, "no_source");

  // Luu y: video_sources.storage_provider_id co the lag sau khi object duoc chuyen kho
  // (migration chi cap nhat storage_objects). Mac dinh tra provider TU storage_objects
  // (nguon su that) — chi dung gia tri tren video_sources khi khong co row object.
  let [url] = await presignGetManyForKeys([{ key: primary.object_key, providerId: null }]);
  if (!url && primary.storage_provider_id) {
    [url] = await presignGetManyForKeys([{ key: primary.object_key, providerId: primary.storage_provider_id }]);
  }

  const siblings = siblingsRes.data;
  const idx = (siblings ?? []).findIndex((s: any) => s.id === episodeId);
  const prev = idx > 0 ? siblings![idx - 1] : null;
  const next = idx >= 0 && idx + 1 < (siblings ?? []).length ? siblings![idx + 1] : null;

  const progress = progressRes.data;

  return {
    episodeId: ep.id,
    seriesId: ep.series_id,
    seriesTitle: (series as any)?.title ?? null,
    episodeNumber: ep.episode_number,
    seasonNumber: ep.season_number,
    title: ep.title ?? null,
    durationSec: ep.duration_sec ?? primary.duration_sec ?? null,
    url,
    mimeType: primary.mime_type,
    container: primary.container,
    width: primary.resolution_w,
    height: primary.resolution_h,
    sources: (sources ?? []).map((s: any) => ({
      id: s.id,
      container: s.container,
      videoCodec: s.video_codec,
      width: s.resolution_w,
      height: s.resolution_h,
      isPlaybackPrimary: Boolean(s.is_playback_primary),
    })),
    prevEpisodeId: prev?.id ?? null,
    nextEpisodeId: next?.id ?? null,
    resumePositionSec: progress ? Number(progress.position_sec ?? 0) : 0,
  };
}

// ---------------- Import batches + worker -------------------------

async function recountBatch(batchId: string) {
  const { data: items } = await supabase
    .from("video_import_items")
    .select("status")
    .eq("batch_id", batchId);
  const completed = (items ?? []).filter((i: any) => ["READY", "SKIPPED_EXISTS"].includes(i.status)).length;
  const failed = (items ?? []).filter((i: any) => i.status === "FAILED").length;
  const status =
    completed + failed >= (items ?? []).length && (items ?? []).length > 0
      ? failed > 0 ? "COMPLETED_WITH_ERRORS" : "COMPLETED"
      : "PROCESSING";
  await supabase
    .from("video_import_batches")
    .update({ completed_items: completed, failed_items: failed, status, updated_at: new Date().toISOString() })
    .eq("id", batchId);
}

export async function createImportBatch(
  seriesId: string,
  profile: string,
  items: Array<{ episodeNumber: string; seasonNumber: number; title?: string | null; videoFilename?: string | null; thumbnailFilename?: string | null }>,
  userId: string
) {
  const { data: series } = await supabase.from("video_series").select("id").eq("id", seriesId).maybeSingle();
  if (!series) throw new ApiError("Không tìm thấy bộ phim.", 404, "not_found");

  const { data: batch, error: bErr } = await supabase
    .from("video_import_batches")
    .insert({ series_id: seriesId, status: "PENDING", profile, created_by: userId })
    .select()
    .single();
  if (bErr) throw new ApiError(`Tạo batch thất bại: ${bErr.message}`, 500);

  const createdItems: any[] = [];
  for (const it of items) {
    const epNum = it.episodeNumber.trim();
    const { data: existingEp } = await supabase
      .from("video_episodes")
      .select("id")
      .eq("series_id", seriesId)
      .eq("season_number", it.seasonNumber)
      .eq("episode_number", epNum)
      .maybeSingle();
    if (existingEp) {
      const { data: row } = await supabase
        .from("video_import_items")
        .insert({
          batch_id: batch.id, episode_id: existingEp.id,
          video_filename: it.videoFilename ?? null, thumbnail_filename: it.thumbnailFilename ?? null,
          episode_number: epNum, season_number: it.seasonNumber, status: "SKIPPED_EXISTS",
        })
        .select()
        .single();
      createdItems.push(row);
      continue;
    }
    const { data: ep, error: epErr } = await supabase
      .from("video_episodes")
      .insert({
        series_id: seriesId, episode_number: epNum, episode_sort: episodeSortOf(epNum),
        season_number: it.seasonNumber, title: it.title ?? null, processing_status: "QUEUED", is_published: false,
      })
      .select()
      .single();
    if (epErr) throw new ApiError(`Tạo tập ${epNum} thất bại: ${epErr.message}`, 500);
    const { data: row } = await supabase
      .from("video_import_items")
      .insert({
        batch_id: batch.id, episode_id: ep.id,
        video_filename: it.videoFilename ?? null, thumbnail_filename: it.thumbnailFilename ?? null,
        episode_number: epNum, season_number: it.seasonNumber, status: "PENDING_UPLOAD",
      })
      .select()
      .single();
    createdItems.push(row);
  }

  await supabase
    .from("video_import_batches")
    .update({ total_items: createdItems.length, updated_at: new Date().toISOString() })
    .eq("id", batch.id);
  await recountBatch(batch.id);
  return { batch: { ...batch, total_items: createdItems.length }, items: createdItems };
}

export async function markItemUploaded(
  itemId: string,
  input: { stagingObjectKey: string; stagingFileSize: number; thumbnailObjectKey?: string | null; thumbnailFileSize?: number | null; direct?: boolean }
) {
  const { data: item } = await supabase.from("video_import_items").select("*").eq("id", itemId).maybeSingle();
  if (!item) throw new ApiError("Không tìm thấy item import.", 404, "not_found");
  if (!item.episode_id) throw new ApiError("Item chưa gắn với tập phim.", 409, "no_episode");
  const { data: ep } = await supabase.from("video_episodes").select("id, series_id").eq("id", item.episode_id).maybeSingle();
  if (!ep) throw new ApiError("Không tìm thấy tập phim.", 404, "not_found");
  const { data: batch } = await supabase.from("video_import_batches").select("profile").eq("id", item.batch_id).maybeSingle();

  const stagingRow = await verifyVideoObject(input.stagingObjectKey, {
    kind: "VIDEO_STAGING", seriesId: ep.series_id, episodeId: ep.id,
    fileSize: input.stagingFileSize,
  });
  await confirmObjectRow(input.stagingObjectKey, stagingRow.status, input.stagingFileSize);

  let thumbRow: any = null;
  if (input.thumbnailObjectKey && input.thumbnailFileSize) {
    thumbRow = await verifyVideoObject(input.thumbnailObjectKey, {
      kind: "EPISODE_THUMBNAIL", seriesId: ep.series_id, episodeId: ep.id,
      fileSize: input.thumbnailFileSize,
    });
    await confirmObjectRow(input.thumbnailObjectKey, thumbRow.status, input.thumbnailFileSize);
    await supabase.from("video_episodes").update({ thumbnail_key: input.thumbnailObjectKey, updated_at: new Date().toISOString() }).eq("id", ep.id);
  }

  // Che do truc tiep (khong nen): dang ky staging lam nguon phat chinh luon, khong tao job
  if (input.direct !== false) {
    const ext = input.stagingObjectKey.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? "";
    const containerMap: Record<string, string> = { mp4: "mp4", mkv: "mkv", webm: "webm", mov: "mov", avi: "avi", m4v: "m4v" };
    await supabase.from("video_sources").update({ is_playback_primary: false }).eq("episode_id", ep.id);
    const { data: src, error: srcErr } = await supabase
      .from("video_sources")
      .insert({
        episode_id: ep.id,
        storage_provider_id: stagingRow.storage_provider_id ?? null,
        object_key: input.stagingObjectKey,
        mime_type: stagingRow.mime_type ?? null,
        container: containerMap[ext] ?? ext ?? null,
        file_size: input.stagingFileSize,
        original_file_size: input.stagingFileSize,
        compression_ratio: 1,
        is_original: true,
        is_playback_primary: true,
        processing_status: "READY",
      })
      .select("id")
      .single();
    if (srcErr) throw new ApiError(`Đăng ký nguồn phát trực tiếp thất bại: ${srcErr.message}`, 500);
    // Tu dong xuat ban tap khi bo phim da xuat ban — tranh loi 404 "Tap chua duoc xuat ban" luc phat
    const { data: seriesRow } = await supabase.from("video_series").select("is_published, title").eq("id", ep.series_id).maybeSingle();
    const isPublished = Boolean((seriesRow as { is_published?: boolean } | null)?.is_published);
    await supabase.from("video_episodes").update({
      processing_status: "READY",
      is_published: isPublished,
      updated_at: new Date().toISOString(),
    }).eq("id", ep.id);
    if (isPublished) {
      await notifyFollowers("video_series", ep.series_id, {
        type: "new_episode",
        title: `Tập mới: ${(seriesRow as any)?.title ?? "Phim"} - Tập ${item.episode_number}`,
        link: `/cinema/series/${ep.series_id}`,
      });
    }
    await supabase.from("video_import_items").update({
      staging_object_key: input.stagingObjectKey,
      thumbnail_object_key: input.thumbnailObjectKey ?? null,
      status: "COMPLETED", updated_at: new Date().toISOString(),
    }).eq("id", item.id);
    await recountBatch(item.batch_id);
    return { itemId: item.id, jobId: null, episodeId: ep.id, direct: true, sourceId: (src as { id: string }).id };
  }

}

export async function getBatch(batchId: string) {
  const { data: batch } = await supabase.from("video_import_batches").select("*").eq("id", batchId).maybeSingle();
  if (!batch) throw new ApiError("Không tìm thấy batch import.", 404, "not_found");
  const { data: items } = await supabase.from("video_import_items").select("*").eq("batch_id", batchId).order("created_at", { ascending: true });
  return { batch, items: items ?? [] };
}

export async function listBatches(seriesId?: string, limit = 20) {
  let q = supabase.from("video_import_batches").select("*").order("created_at", { ascending: false }).limit(limit);
  if (seriesId) q = q.eq("series_id", seriesId);
  const { data, error } = await q;
  if (error) throw new ApiError(`Lấy danh sách batch thất bại: ${error.message}`, 500);
  return data ?? [];
}
