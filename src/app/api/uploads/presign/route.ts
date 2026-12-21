// POST /api/uploads/presign — cap presigned PUT URL (browser -> storage provider duoc chon)
// Kinds: PAGE/COVER (manga, mediaPurpose=manga), VIDEO_COVER/EPISODE_THUMBNAIL/
// VIDEO_STAGING (cinema, mediaPurpose=video). Video da nen chi upload qua worker presign.
import { NextRequest, NextResponse } from "next/server";
import { ok, fail, parseBody, requireAdminMutation, withErrorHandling, ApiError } from "@/lib/api";
import { presignSchema, MAX_FILE_SIZE } from "@/schemas";
import { supabase } from "@/lib/supabase";
import { extFromMime, pageObjectKey, coverObjectKey } from "@/lib/r2";
import {
  acquireUploadSlot,
  presignPutFor,
} from "@/lib/storage/manager";
import { getDbModeStatus, getVideoColumnsStatus } from "@/lib/storage/registry";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function rand8(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export const POST = withErrorHandling(async (req: NextRequest) => {
  const user = await requireAdminMutation(req);

  const rl = await hitRateLimit(`presign:${user.id}`, RATE_LIMITS.presign.limit, RATE_LIMITS.presign.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều yêu cầu presign, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }

  const input = await parseBody(req, presignSchema);

  const isVideoKind =
    input.kind === "VIDEO_COVER" || input.kind === "EPISODE_THUMBNAIL" || input.kind === "VIDEO_STAGING";

  const fileExt = input.fileName.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? "";
  const ext =
    extFromMime(input.mimeType) ??
    (isVideoKind && ["mp4", "mkv", "webm", "mov", "avi", "m4v"].includes(fileExt) ? fileExt : null);
  if (!ext) {
    throw new ApiError("Định dạng file không được hỗ trợ.", 400, "bad_mime");
  }
  if (!isVideoKind && input.fileSize > MAX_FILE_SIZE) {
    throw new ApiError("Mỗi ảnh tối đa 100MB.", 413, "too_large");
  }
  if (input.kind === "VIDEO_COVER" || input.kind === "EPISODE_THUMBNAIL") {
    if (input.fileSize > MAX_FILE_SIZE) {
      throw new ApiError("Ảnh bìa/thumbnail tối đa 100MB.", 413, "too_large");
    }
    if (!extFromMime(input.mimeType)) {
      throw new ApiError("Ảnh bìa/thumbnail phải là ảnh (JPEG/PNG/WebP/AVIF/GIF).", 400, "bad_mime");
    }
  }

  // Xac thuc quan he du lieu theo kind
  let videoSeriesId: string | null = input.videoSeriesId ?? null;
  let videoEpisodeId: string | null = input.videoEpisodeId ?? null;
  if (input.kind === "PAGE") {
    if (!input.chapterId) {
      return fail("Thiếu ID chương để upload trang.", 400, "missing_chapter");
    }
    const { data: chapter } = await supabase.from("chapters").select("id, manga_id").eq("id", input.chapterId).maybeSingle();
    if (!chapter || chapter.manga_id !== input.mangaId) {
      return fail("Chương không thuộc truyện này.", 404, "not_found");
    }
  } else if (input.kind === "COVER") {
    const { data: manga } = await supabase.from("mangas").select("id").eq("id", input.mangaId).maybeSingle();
    if (!manga) return fail("Không tìm thấy truyện.", 404, "not_found");
  } else if (input.kind === "VIDEO_COVER") {
    if (!videoSeriesId) return fail("Thiếu ID bộ phim cho ảnh bìa video.", 400, "missing_series");
    const { data: series } = await supabase.from("video_series").select("id").eq("id", videoSeriesId).maybeSingle();
    if (!series) return fail("Không tìm thấy bộ phim.", 404, "not_found");
  } else if (input.kind === "EPISODE_THUMBNAIL") {
    if (!videoEpisodeId) return fail("Thiếu ID tập cho thumbnail.", 400, "missing_episode");
    const { data: ep } = await supabase.from("video_episodes").select("id, series_id").eq("id", videoEpisodeId).maybeSingle();
    if (!ep) return fail("Không tìm thấy tập phim.", 404, "not_found");
    videoSeriesId = ep.series_id;
  } else if (input.kind === "VIDEO_STAGING") {
    if (!videoEpisodeId) return fail("Thiếu ID tập cho video staging.", 400, "missing_episode");
    const { data: ep } = await supabase.from("video_episodes").select("id, series_id").eq("id", videoEpisodeId).maybeSingle();
    if (!ep) return fail("Không tìm thấy tập phim.", 404, "not_found");
    videoSeriesId = ep.series_id;
  }

  const providerRef = input.storageProviderId?.trim() ? input.storageProviderId.trim() : undefined;
  const slot = await acquireUploadSlot(input.fileSize, {
    providerId: providerRef,
    providerCode: providerRef,
    mediaPurpose: isVideoKind ? "video" : "manga",
  });

  let baseKey: string;
  if (input.kind === "PAGE" && input.chapterId) {
    baseKey = pageObjectKey(input.mangaId, input.chapterId, input.pageNumber ?? 0, ext);
  } else if (input.kind === "COVER") {
    baseKey = coverObjectKey(input.mangaId, ext);
  } else if (input.kind === "VIDEO_COVER") {
    baseKey = `videos/${videoSeriesId}/cover-${rand8()}.${ext}`;
  } else if (input.kind === "EPISODE_THUMBNAIL") {
    baseKey = `videos/${videoSeriesId}/episodes/${videoEpisodeId}/thumb-${rand8()}.${ext}`;
  } else {
    baseKey = `videos/${videoSeriesId}/staging/${videoEpisodeId}-${rand8()}.${ext}`;
  }
  const objectKey = slot.keyFor(baseKey);
  const dbStatus = await getDbModeStatus();
  const hasVideoCols = await getVideoColumnsStatus();

  let storageObjectId: string | undefined;
  try {
    const insertPayload: Record<string, unknown> = {
      object_key: objectKey,
      kind: input.kind,
      status: "PENDING",
      file_name: input.fileName,
      file_size: input.fileSize,
      mime_type: input.mimeType,
      manga_id: input.kind === "PAGE" || input.kind === "COVER" ? input.mangaId : null,
      chapter_id: input.kind === "PAGE" ? input.chapterId ?? null : null,
    };
    if (dbStatus.providerIdColumn && slot.provider.source === "db") {
      insertPayload.storage_provider_id = slot.provider.id;
    }
    if (hasVideoCols && isVideoKind) {
      insertPayload.video_series_id = videoSeriesId;
      insertPayload.video_episode_id = videoEpisodeId;
    }
    const { data: storageObject, error: soErr } = await supabase
      .from("storage_objects")
      .insert(insertPayload)
      .select("id")
      .single();
    if (soErr) throw new ApiError(`Tạo storage object thất bại: ${soErr.message}`, 500);
    storageObjectId = (storageObject as { id: string }).id;
  } catch (err) {
    await slot.release().catch(() => undefined);
    throw err;
  }

  try {
    const uploadUrl = await presignPutFor(slot.provider, {
      key: objectKey,
      contentType: input.mimeType,
      contentLength: input.fileSize,
      expiresIn: 15 * 60,
    });
    // Reservation chi can cho toi khi co row storage_objects PENDING: usage
    // sau do tinh phan PENDING con tuoi, nen giai phong ngay de khong ro ri
    // reserved_bytes (truoc day moi upload deu ro ri vinh vien).
    await slot.release().catch(() => undefined);
    return ok({
      objectKey,
      uploadUrl,
      storageObjectId,
      storageProviderId: slot.provider.id,
      storageProviderCode: slot.provider.code,
    });
  } catch (err) {
    await slot.release().catch(() => undefined);
    if (storageObjectId) {
      try {
        await supabase.from("storage_objects").delete().eq("id", storageObjectId);
      } catch {
        /* row PENDING se duoc cleanup xu ly */
      }
    }
    throw err;
  }
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
