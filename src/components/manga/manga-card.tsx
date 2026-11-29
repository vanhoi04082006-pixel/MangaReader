"use client";

import { Heart, Layers, BookOpen } from "lucide-react";
import { CoverImage } from "@/components/manga/cover-image";
import { ProgressBar } from "@/components/common/progress-bar";
import { navigate } from "@/lib/client/hash-router";
import type { MangaSummaryDto } from "@/types";
import type { MangaStatus } from "@/schemas";
import { cn } from "@/lib/utils";

export const STATUS_LABELS: Record<MangaStatus, string> = {
  ONGOING: "Đang ra",
  COMPLETED: "Hoàn thành",
  HIATUS: "Tạm dừng",
  DROPPED: "Ngừng làm",
};

const STATUS_DOT: Record<MangaStatus, string> = {
  ONGOING: "bg-emerald-500",
  COMPLETED: "bg-violet-400",
  HIATUS: "bg-amber-500",
  DROPPED: "bg-zinc-500",
};

/**
 * Thẻ truyện của Reader App — bìa 2:3 là trung tâm, metadata tối thiển.
 * KHÔNG chứa nút quản trị; mọi thao tác CRUD nằm trong khu vực /admin.
 */
export function MangaCard({ manga }: { manga: MangaSummaryDto }) {
  const hasProgress = Boolean(manga.progress && manga.progress.pageCount > 0);
  const progressPercent =
    hasProgress && manga.progress
      ? Math.min(100, (manga.progress.pageNumber / Math.max(1, manga.progress.pageCount)) * 100)
      : 0;

  return (
    <a
      href={`#/manga/${manga.id}`}
      className="press-feedback group block focus-visible:outline-none"
      aria-label={`${manga.title} — ${manga.chapterCount} chương${hasProgress ? ", đang đọc" : ""}`}
    >
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl border bg-muted shadow-sm transition-colors duration-200 group-hover:border-primary/40">
        <CoverImage src={manga.coverUrl} alt={`Bìa truyện ${manga.title}`} />

        {/* Lớp mờ chân bìa để chữ số chương đọc được trên ảnh */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/70 to-transparent" />

        {/* Trái tim yêu thích — góc phải */}
        {manga.isFavorite && (
          <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 backdrop-blur-sm">
            <Heart className="h-3.5 w-3.5 fill-primary text-primary" aria-label="Yêu thích" />
          </span>
        )}

        {/* Số chương trên nền mờ chân bìa — luôn hiển thị (không phụ thuộc hover) */}
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 p-2 text-[11px] font-medium text-white/95">
          <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="tabular-nums">{manga.chapterCount}</span>
          <span className="opacity-50">ch.</span>
        </div>

        {/* Tiến độ đọc — dải mảnh sát đáy */}
        {hasProgress && (
          <ProgressBar
            value={progressPercent}
            className="absolute inset-x-0 bottom-0 h-1 rounded-none bg-black/40"
            label={`Đã đọc ${progressPercent.toFixed(0)}% chương ${manga.progress?.chapterNumber}`}
          />
        )}
      </div>

      <div className="mt-1.5 space-y-0.5">
        <h3 className="line-clamp-2 text-[13px] font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">
          {manga.title}
        </h3>
        <p className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
          <BookOpen className="h-3 w-3 shrink-0" aria-hidden />
          <span className="truncate">{manga.author ?? "Chưa rõ tác giả"}</span>
        </p>
      </div>
    </a>
  );
}

/** Grid 2 cột mobile → nhiều cột desktop (bìa 2:3 đều nhau). */
export function MangaGrid({ mangas }: { mangas: MangaSummaryDto[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-4 min-[420px]:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
      {mangas.map((m) => (
        <MangaCard key={m.id} manga={m} />
      ))}
    </div>
  );
}

/** Hàng truyện dạng danh sách — dùng ở thư viện (List View) và yêu thích. */
export function MangaListItem({ manga }: { manga: MangaSummaryDto }) {
  const hasProgress = Boolean(manga.progress && manga.progress.pageCount > 0);
  const progressPercent =
    hasProgress && manga.progress
      ? Math.min(100, (manga.progress.pageNumber / Math.max(1, manga.progress.pageCount)) * 100)
      : 0;

  return (
    <a
      href={`#/manga/${manga.id}`}
      className="press-feedback group flex items-center gap-3 rounded-xl border bg-card p-2.5 transition-colors hover:border-primary/35 hover:bg-accent/40 sm:gap-4 sm:p-3"
      aria-label={manga.title}
    >
      <div className="relative h-[86px] w-14 shrink-0 overflow-hidden rounded-lg border bg-muted sm:h-[96px] sm:w-16">
        <CoverImage src={manga.coverUrl} alt={`Bìa ${manga.title}`} />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h3 className="truncate text-sm font-semibold transition-colors group-hover:text-primary">
            {manga.title}
          </h3>
          {manga.isFavorite && (
            <Heart className="h-3.5 w-3.5 shrink-0 fill-primary text-primary" aria-label="Yêu thích" />
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">{manga.author ?? "Chưa rõ tác giả"}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[manga.status])} aria-hidden />
            {STATUS_LABELS[manga.status]}
          </span>
          <span className="tabular-nums">{manga.chapterCount} chương</span>
          <span className="tabular-nums">{manga.pageCount.toLocaleString("vi-VN")} trang</span>
        </div>
        <div className="mt-1.5 sm:hidden">
          {hasProgress ? (
            <ProgressBar value={progressPercent} label="Tiến độ đọc" />
          ) : null}
        </div>
      </div>

      <div className="hidden w-28 shrink-0 sm:block">
        {hasProgress ? (
          <div className="space-y-1">
            <ProgressBar value={progressPercent} label="Tiến độ đọc" />
            <p className="text-right text-[10px] text-muted-foreground">
              Ch. {manga.progress?.chapterNumber}
            </p>
          </div>
        ) : (
          <p className="text-right text-[11px] text-muted-foreground">Chưa đọc</p>
        )}
      </div>
    </a>
  );
}
