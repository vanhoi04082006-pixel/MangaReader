"use client";

// Thanh phan dung chung cua Cinema: poster card 2:3, episode card 16:9, tieu de muc.

import { Play } from "lucide-react";
import { cn } from "@/lib/utils";
import type { VideoEpisodeDto, VideoSeriesDto } from "@/types";

/**
 * Anh tap dang doc trong khung ngang: nen blur tu chinh anh phu kin khung,
 * anh chinh hien tron ven (object-contain) — khong con hai khoang den hai ben.
 */
export function ThumbImage({ src, alt = "" }: { src: string; alt?: string }) {
  return (
    <>
      <img src={src} alt="" aria-hidden loading="lazy" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-sm" />
      <img src={src} alt={alt} loading="lazy" className="relative h-full w-full object-contain" />
    </>
  );
}

export function SectionTitle({ title, href }: { title: string; href?: string }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="text-lg font-bold tracking-tight sm:text-xl">{title}</h2>
      {href && (
        <a href={`#${href}`} className="shrink-0 text-sm font-medium text-primary hover:underline">
          Xem tất cả
        </a>
      )}
    </div>
  );
}

export function PosterCard({ series }: { series: VideoSeriesDto }) {
  return (
    <a
      href={`#/cinema/series/${series.id}`}
      className="press-feedback group block focus-visible:outline-none"
      aria-label={`${series.title} — ${series.episodeCount} tập`}
    >
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg border border-border bg-muted transition-colors group-hover:border-primary/50">
        {series.coverUrl ? (
          <img src={series.coverUrl} alt={`Poster ${series.title}`} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center p-3 text-center text-xs text-muted-foreground">
            {series.title}
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/75 to-transparent" />
        <span className="absolute bottom-1.5 left-2 rounded-sm bg-black/65 px-1.5 py-0.5 text-[11px] font-semibold text-white">
          {series.episodeCount} tập
        </span>
        <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/90 text-primary-foreground">
            <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden />
          </span>
        </span>
      </div>
      <p className="mt-1.5 line-clamp-1 text-sm font-semibold leading-snug group-hover:text-primary">{series.title}</p>
      <p className="truncate text-xs text-muted-foreground">
        {[series.releaseYear, series.status === "COMPLETED" ? "Hoàn thành" : series.status === "ONGOING" ? "Đang ra" : series.status].filter(Boolean).join(" · ")}
      </p>
    </a>
  );
}

/**
 * Ten tap theo dinh dang "<Ten bo> - Tap N" (vd "Sister Breeder - Tập 1").
 * Tieu de rieng (neu co, khac mac dinh "Tap N") duoc noi them sau dau " — ".
 */
export function episodeLabel(episodeNumber: string, title?: string | null, seriesTitle?: string | null): string {
  const base = `Tập ${episodeNumber}`;
  const head = seriesTitle?.trim() ? `${seriesTitle.trim()} - ${base}` : base;
  const t = title?.trim();
  if (!t || t.toLowerCase() === base.toLowerCase() || t.toLowerCase() === head.toLowerCase()) return head;
  return `${head} — ${t}`;
}

export function formatDuration(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec)) return "";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}

export function EpisodeCard({
  episode,
  watchedPercent,
}: {
  episode: VideoEpisodeDto;
  watchedPercent?: number;
}) {
  const label = episodeLabel(episode.episodeNumber, episode.title, episode.seriesTitle);
  return (
    <a
      href={`#/cinema/watch/${episode.seriesId}/${episode.id}`}
      className={cn(
        "press-feedback group block focus-visible:outline-none",
        episode.processingStatus !== "READY" && "pointer-events-none opacity-50"
      )}
      aria-label={label}
    >
      <div className="relative aspect-video overflow-hidden rounded-md border border-border bg-black transition-colors group-hover:border-primary/50">
        {episode.thumbnailUrl ? (
          <ThumbImage src={episode.thumbnailUrl} />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">Chưa có thumbnail</div>
        )}
        <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/90 text-primary-foreground">
            <Play className="ml-0.5 h-4.5 w-4.5 fill-current" aria-hidden />
          </span>
        </span>
        <span className="absolute left-1.5 top-1.5 rounded-sm bg-black/65 px-1.5 py-0.5 text-[11px] font-bold text-white">
          {episode.seasonNumber > 1 ? `S${episode.seasonNumber} · ` : ""}Tập {episode.episodeNumber}
        </span>
        {episode.durationSec ? (
          <span className="absolute bottom-1.5 right-1.5 rounded-sm bg-black/65 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">
            {formatDuration(episode.durationSec)}
          </span>
        ) : null}
        {watchedPercent !== undefined && watchedPercent > 0 && (
          <span className="absolute inset-x-0 bottom-0 h-1 bg-white/25">
            <span className="block h-full bg-primary" style={{ width: `${Math.min(100, watchedPercent)}%` }} />
          </span>
        )}
      </div>
      <p className="mt-1 line-clamp-1 text-sm font-medium group-hover:text-primary">{label}</p>
    </a>
  );
}
