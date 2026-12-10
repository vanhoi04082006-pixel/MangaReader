// POST /api/mangas/:id/cover/from-page — dat anh bia tu 1 trang cua truyen
// Copy server-side trong CUNG kho voi trang nguon (khong di chuyen kho).
import { NextRequest, NextResponse } from "next/server";
import { ok, requireAdminDestructive, parseBody, fail, withErrorHandling, ApiError } from "@/lib/api";
import { setCoverFromPageSchema } from "@/schemas";
import { supabase } from "@/lib/supabase";
import { coverObjectKey, extFromMime } from "@/lib/r2";
import { adjustUsedByKey, copyBetween } from "@/lib/storage/manager";
import {
  getDbModeStatus,
  listProviders,
  resolveProviderForKey,
  stripProviderPrefix,
  withProviderPrefix,
} from "@/lib/storage/registry";
import { setMangaCover } from "@/services/manga-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminDestructive(req);
  const { id: mangaId } = await ctx.params;
  const { pageId } = await parseBody(req, setCoverFromPageSchema);

  const { data: page } = await supabase
    .from("pages")
    .select("object_key, file_name, file_size, mime_type, chapter_id")
    .eq("id", pageId)
    .maybeSingle();
  if (!page) return fail("Trang không thuộc truyện này.", 404, "not_found");

  const { data: chapter } = await supabase
    .from("chapters")
    .select("manga_id")
    .eq("id", page.chapter_id)
    .maybeSingle();
  if (!chapter || chapter.manga_id !== mangaId) {
    return fail("Trang không thuộc truyện này.", 404, "not_found");
  }

  // Provider cua trang nguon (de copy cung kho + gan attribution dung)
  const dbStatus = await getDbModeStatus();
  const srcCols = dbStatus.providerIdColumn
    ? "object_key, storage_provider_id"
    : "object_key";
  const { data: srcRow } = await supabase
    .from("storage_objects")
    .select(srcCols)
    .eq("object_key", page.object_key)
    .maybeSingle();
  const srcProviderId = (srcRow as { storage_provider_id?: string | null } | null)
    ?.storage_provider_id ?? null;
  const providers = await listProviders();
  const srcProvider = resolveProviderForKey(providers, page.object_key, srcProviderId);
  const defaultCode =
    [...providers].sort((a, b) => a.priority - b.priority).find((p) => p.enabled)?.code ??
    [...providers].sort((a, b) => a.priority - b.priority)[0]?.code;

  const ext = extFromMime(page.mime_type) ?? "jpg";
  const baseKey = coverObjectKey(mangaId, ext);
  const newKey =
    dbStatus.dbMode || !srcProvider || srcProvider.code === defaultCode
      ? stripProviderPrefix(baseKey)
      : withProviderPrefix(srcProvider.code, baseKey);

  await copyBetween({
    srcKey: page.object_key,
    srcProviderId,
    destKey: newKey,
    destProviderId: srcProvider?.id ?? null,
    contentType: page.mime_type,
  });

  const { error: insertErr } = await supabase.from("storage_objects").insert({
    object_key: newKey,
    kind: "COVER",
    status: "CONFIRMED",
    confirmed_at: new Date().toISOString(),
    manga_id: mangaId,
    chapter_id: null,
    file_name: page.file_name,
    file_size: Number(page.file_size),
    mime_type: page.mime_type,
    ...(dbStatus.providerIdColumn && srcProvider?.source === "db"
      ? { storage_provider_id: srcProvider.id }
      : {}),
  });
  if (insertErr) throw new ApiError(`Tạo metadata ảnh bìa thất bại: ${insertErr.message}`, 500);

  // Object CONFIRMED moi (copy server-side, chua tung reserve) -> cong used tuong ung
  await adjustUsedByKey(newKey, srcProvider?.id ?? srcProviderId, Number(page.file_size) || 0);

  const result = await setMangaCover(mangaId, newKey);
  return ok(result);
});
