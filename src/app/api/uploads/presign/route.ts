// POST /api/uploads/presign — cap presigned PUT URL (browser -> storage provider duoc chon)
// Moi URL duoc track bang StorageObject (PENDING) de xu ly orphan.
//
// Bao mat:
// - requireAdmin (chi admin duoc cap URL)
// - KY ca Content-Length (fileSize da khai bao) -> provider tu choi neu sai kich thuoc
// - Chon kho theo strategy (mac dinh priority-fill) + reserve dung luong nguyen tu
//   (RPC atomic o DB mode / ledger o env fallback). Tat ca kho day -> 507 quota_exceeded.
// - storageProviderId (tu client) = manual selection — khong tu dong spill sang kho khac.
import { NextRequest, NextResponse } from "next/server";
import { ok, fail, parseBody, requireAdminMutation, withErrorHandling, ApiError } from "@/lib/api";
import { presignSchema, MAX_FILE_SIZE } from "@/schemas";
import { supabase } from "@/lib/supabase";
import { extFromMime, pageObjectKey, coverObjectKey } from "@/lib/r2";
import {
  acquireUploadSlot,
  presignPutFor,
} from "@/lib/storage/manager";
import { getDbModeStatus } from "@/lib/storage/registry";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const ext = extFromMime(input.mimeType);
  if (!ext) {
    throw new ApiError("Định dạng ảnh không được hỗ trợ.", 400, "bad_mime");
  }
  if (input.fileSize > MAX_FILE_SIZE) {
    throw new ApiError("Mỗi ảnh tối đa 100MB.", 413, "too_large");
  }

  if (input.kind === "PAGE") {
    if (!input.chapterId) {
      return fail("Thiếu ID chương để upload trang.", 400, "missing_chapter");
    }
    const { data: chapter } = await supabase.from("chapters").select("id, manga_id").eq("id", input.chapterId).maybeSingle();
    if (!chapter || chapter.manga_id !== input.mangaId) {
      return fail("Chương không thuộc truyện này.", 404, "not_found");
    }
  } else {
    const { data: manga } = await supabase.from("mangas").select("id").eq("id", input.mangaId).maybeSingle();
    if (!manga) return fail("Không tìm thấy truyện.", 404, "not_found");
  }

  // Chon kho + reserve dung luong (atomic). Nem ApiError 507 neu tat ca kho day.
  const providerRef = input.storageProviderId?.trim() ? input.storageProviderId.trim() : undefined;
  const slot = await acquireUploadSlot(input.fileSize, {
    providerId: providerRef,
    providerCode: providerRef,
  });

  const baseKey =
    input.kind === "PAGE" && input.chapterId
      ? pageObjectKey(input.mangaId, input.chapterId, input.pageNumber ?? 0, ext)
      : coverObjectKey(input.mangaId, ext);
  const objectKey = slot.keyFor(baseKey);
  const dbStatus = await getDbModeStatus();

  let storageObjectId: string | undefined;
  try {
    const insertPayload: Record<string, unknown> = {
      object_key: objectKey,
      kind: input.kind,
      status: "PENDING",
      file_name: input.fileName,
      file_size: input.fileSize,
      mime_type: input.mimeType,
      manga_id: input.mangaId,
      chapter_id: input.kind === "PAGE" ? input.chapterId ?? null : null,
    };
    if (dbStatus.providerIdColumn && slot.provider.source === "db") {
      insertPayload.storage_provider_id = slot.provider.id;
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
    return ok({
      objectKey,
      uploadUrl,
      storageObjectId,
      storageProviderId: slot.provider.id,
      storageProviderCode: slot.provider.code,
    });
  } catch (err) {
    // Giai phong reserve + xoa row PENDING vua tao (chua co object nao tren provider)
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
