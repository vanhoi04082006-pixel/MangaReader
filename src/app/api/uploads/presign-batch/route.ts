// POST /api/uploads/presign-batch — cap presigned PUT URL CHO NHIEU
// file trong 1 request (toi da 100). Giam so request presign tu N
// thanh ceil(N/100).
//
// Multi-storage: ca batch di vao MOT kho duoc chon theo strategy
// (reserve theo TONGBATCH bytes, nguyen tu). Manual qua storageProviderId.
import { NextRequest, NextResponse } from "next/server";
import { ok, parseBody, requireAdminMutation, withErrorHandling, ApiError } from "@/lib/api";
import { presignBatchSchema } from "@/schemas";
import { supabase } from "@/lib/supabase";
import { extFromMime, pageObjectKey } from "@/lib/r2";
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

  const input = await parseBody(req, presignBatchSchema);

  if (!input.chapterId) {
    throw new ApiError("Thiếu ID chương để upload trang (batch chỉ dành cho PAGE).", 400, "missing_chapter");
  }

  const { data: chapter, error: chapterErr } = await supabase
    .from("chapters")
    .select("id, manga_id")
    .eq("id", input.chapterId)
    .maybeSingle();
  if (chapterErr) throw new ApiError(`Kiểm tra chương thất bại: ${chapterErr.message}`, 500);
  if (!chapter || chapter.manga_id !== input.mangaId) {
    throw new ApiError("Chương không thuộc truyện này.", 404, "not_found");
  }

  for (const item of input.items) {
    if (!extFromMime(item.mimeType)) {
      throw new ApiError("Định dạng ảnh không được hỗ trợ.", 400, "bad_mime");
    }
  }

  const batchBytes = input.items.reduce((s, it) => s + it.fileSize, 0);
  const providerRef = input.storageProviderId?.trim() ? input.storageProviderId.trim() : undefined;
  const slot = await acquireUploadSlot(batchBytes, {
    providerId: providerRef,
    providerCode: providerRef,
    mediaPurpose: "manga",
  });
  const dbStatus = await getDbModeStatus();

  const rows = input.items.map((item) => {
    const ext = extFromMime(item.mimeType) ?? "jpg";
    const baseKey = pageObjectKey(input.mangaId, input.chapterId!, item.pageNumber ?? 0, ext);
    return {
      object_key: slot.keyFor(baseKey),
      kind: "PAGE",
      status: "PENDING",
      file_name: item.fileName,
      file_size: item.fileSize,
      mime_type: item.mimeType,
      manga_id: input.mangaId,
      chapter_id: input.chapterId,
      ...(dbStatus.providerIdColumn && slot.provider.source === "db"
        ? { storage_provider_id: slot.provider.id }
        : {}),
    };
  });

  let inserted: Array<{ id: string; object_key: string }> | null = null;
  try {
    const { data, error: soErr } = await supabase
      .from("storage_objects")
      .insert(rows)
      .select("id, object_key");
    if (soErr) throw new ApiError(`Tạo storage object thất bại: ${soErr.message}`, 500);
    if (!data || data.length !== rows.length) {
      throw new ApiError("Tạo storage object thất bại (số row không khớp).", 500);
    }
    inserted = data as Array<{ id: string; object_key: string }>;
  } catch (err) {
    await slot.release().catch(() => undefined);
    throw err;
  }

  try {
    const items = await Promise.all(
      rows.map(async (row, i) => {
        const uploadUrl = await presignPutFor(slot.provider, {
          key: row.object_key,
          contentType: input.items[i].mimeType,
          contentLength: input.items[i].fileSize,
          expiresIn: 15 * 60,
        });
        return {
          objectKey: row.object_key,
          uploadUrl,
          storageObjectId: inserted![i].id,
          storageProviderId: slot.provider.id,
          storageProviderCode: slot.provider.code,
        };
      })
    );
    return ok({ items, batchSize: items.length });
  } catch (err) {
    await slot.release().catch(() => undefined);
    if (inserted && inserted.length > 0) {
      try {
        await supabase
          .from("storage_objects")
          .delete()
          .in("id", inserted.map((r) => r.id));
      } catch {
        /* rows PENDING se duoc cleanup xu ly */
      }
    }
    throw err;
  }
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
