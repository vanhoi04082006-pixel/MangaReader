// =============================================================
// Dashboard service: tong hop so lieu thuc te tu DB (Supabase REST)
// =============================================================

import { supabase } from "@/lib/supabase";
import { getTotalThresholdBytes } from "@/lib/storage/manager";
import { continueReading } from "@/services/progress-service";
import { getMangaSummaries } from "@/services/manga-service";
import { getStorageUsageCached } from "@/services/storage-service";
import type { DashboardDto, RecentUploadItemDto } from "@/types";

// Dem so lieu toan cuc cho dashboard: cache 60s (nhieu nguoi mo trang chu
// lien tuc trong khi so lieu thay doi cham). favoriteCount van theo tung user.
const GLOBAL_COUNTS_TTL_MS = 60_000;
let globalCountsCache: {
  at: number;
  value: { mangaCount: number; chapterCount: number; pageCount: number; genreCount: number };
} | null = null;

async function getGlobalCounts() {
  if (globalCountsCache && Date.now() - globalCountsCache.at < GLOBAL_COUNTS_TTL_MS) {
    return globalCountsCache.value;
  }
  const [mangaCount, chapterCount, pageCount, genreCount] = await Promise.all([
    supabase.from("mangas").select("*", { count: "exact", head: true }),
    supabase.from("chapters").select("*", { count: "exact", head: true }),
    supabase.from("pages").select("*", { count: "exact", head: true }),
    supabase.from("genres").select("*", { count: "exact", head: true }),
  ]);
  const value = {
    mangaCount: mangaCount.count ?? 0,
    chapterCount: chapterCount.count ?? 0,
    pageCount: pageCount.count ?? 0,
    genreCount: genreCount.count ?? 0,
  };
  globalCountsCache = { at: Date.now(), value };
  return value;
}

export async function getDashboard(userId: string): Promise<DashboardDto> {
  const storageQuotaBytes = await getTotalThresholdBytes();

  // So luong truyen hien thi o muc "Truyen moi them" (dashboard)
  const RECENTLY_ADDED_LIMIT = 14;

  // FIX: dung luong phai la SUM(file_size) cua TOAN BO row CONFIRMED.
  // Cu: 1 query khong phan trang → PostgREST chi tra 1000 row dau →
  // dung luong bi thieu (312MB thay vi ~2.6GB). Nay: helper phan trang
  // + cache 60s (dashboard/sidebar goi lien tuc).
  const [usage, counts, favoriteCount] = await Promise.all([
    getStorageUsageCached(),
    getGlobalCounts(),
    supabase.from("favorites").select("*", { count: "exact", head: true }).eq("user_id", userId),
  ]);

  const storageUsedBytes = usage.confirmedBytes;

  const [continueList, recentMangasRes, recentUploadsRaw] = await Promise.all([
    continueReading(userId, 8),
    supabase.from("mangas").select("id").order("created_at", { ascending: false }).limit(RECENTLY_ADDED_LIMIT),
    supabase
      .from("storage_objects")
      .select("*, manga:mangas(title), chapter:chapters(chapter_number)")
      .eq("status", "CONFIRMED")
      .eq("kind", "PAGE")
      .order("confirmed_at", { ascending: false })
      .limit(10),
  ]);

  const recentlyAdded = await getMangaSummaries((recentMangasRes.data ?? []).map((m: any) => m.id), userId);

  const recentUploads: RecentUploadItemDto[] = (recentUploadsRaw.data ?? []).map((u: any) => ({
    id: u.id,
    fileName: u.file_name,
    kind: u.kind,
    fileSize: Number(u.file_size),
    createdAt: (u.confirmed_at ?? u.created_at),
    mangaTitle: u.manga?.title ?? null,
    chapterNumber: u.chapter?.chapter_number ?? null,
  }));

  return {
    mangaCount: counts.mangaCount,
    chapterCount: counts.chapterCount,
    pageCount: counts.pageCount,
    storageUsedBytes,
    storageQuotaBytes,
    favoriteCount: favoriteCount.count ?? 0,
    genreCount: counts.genreCount,
    continueReading: continueList,
    recentlyAdded,
    recentUploads,
  };
}