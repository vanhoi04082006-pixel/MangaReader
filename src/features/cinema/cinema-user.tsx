"use client";

// Cinema Favorites + Watch History (thu vien ca nhan cua Cinema).

import { Clapperboard, Heart, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useVideoFavorites, useWatchHistory } from "@/hooks/queries";
import { PosterCard, formatDuration } from "@/features/cinema/cinema-shared";
import { formatDateTime } from "@/utils/format";

export function CinemaFavorites() {
  const favorites = useVideoFavorites();
  if (favorites.isError) return <ErrorState message="Không tải được danh sách yêu thích." onRetry={() => void favorites.refetch()} />;
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Yêu thích</h1>
      {favorites.isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[2/3] w-full rounded-lg" />
          ))}
        </div>
      ) : (favorites.data?.items ?? []).length === 0 ? (
        <EmptyState icon={Heart} title="Chưa có phim yêu thích" description="Bấm biểu tượng trái tim ở trang chi tiết phim để lưu tại đây." />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-6">
          {(favorites.data?.items ?? []).map((s) => (
            <PosterCard key={s.id} series={s} />
          ))}
        </div>
      )}
    </div>
  );
}

export function CinemaHistory() {
  const history = useWatchHistory(1, 30);
  if (history.isError) return <ErrorState message="Không tải được lịch sử xem." onRetry={() => void history.refetch()} />;
  const items = history.data?.items ?? [];
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Đang xem / Lịch sử</h1>
      {history.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-lg" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={History} title="Chưa xem phim nào" description="Các tập bạn đã xem sẽ lưu tiến độ và hiển thị tại đây." action={<Button size="sm" variant="outline" onClick={() => { location.hash = "#/cinema/library"; }}>Khám phá phim</Button>} />
      ) : (
        <ul className="divide-y rounded-xl border border-border bg-card">
          {items.map((item) => (
            <li key={item.id}>
              <a href={`#/cinema/watch/${item.seriesId}/${item.episodeId}`} className="flex items-center gap-3 p-3 transition-colors hover:bg-accent/50">
                <span className="relative h-14 w-24 shrink-0 overflow-hidden rounded-md bg-muted sm:h-16 sm:w-28">
                  {item.thumbnailUrl ? (
                    <img src={item.thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center"><Clapperboard className="h-5 w-5 text-muted-foreground" aria-hidden /></span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{item.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    Tập {item.episodeNumber}
                    {item.episodeTitle ? ` — ${item.episodeTitle}` : ""}
                    {item.durationSec ? ` · ${formatDuration(item.durationSec)}` : ""}
                  </span>
                  <span className="block text-[11px] text-muted-foreground">Xem lúc {formatDateTime(item.watchedAt)}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
