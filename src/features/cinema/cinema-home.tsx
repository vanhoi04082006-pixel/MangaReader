"use client";

// Cinema Home — featured lon (cover lam backdrop), dang xem, moi cap nhat, the loai.
// Khong hero SaaS: noi dung phim xuat hien ngay tren man hinh dau.

import { ChevronRight, Play } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Clapperboard } from "lucide-react";
import {
  useContinueWatching,
  useVideoGenres,
  useVideoSeriesList,
} from "@/hooks/queries";
import { navigate } from "@/lib/client/hash-router";
import { PosterCard, SectionTitle, formatDuration } from "@/features/cinema/cinema-shared";

export function CinemaHome() {
  const featured = useVideoSeriesList({ sort: "updatedAt", page: 1, pageSize: 12 });
  const continueWatching = useContinueWatching();
  const genres = useVideoGenres();

  const hero = (featured.data?.items ?? []).find((s) => s.coverUrl) ?? (featured.data?.items ?? [])[0];
  const rest = (featured.data?.items ?? []).filter((s) => s.id !== hero?.id).slice(0, 8);
  const cont = continueWatching.data?.items ?? [];

  if (featured.isError) {
    return <ErrorState message="Không tải được danh sách phim." onRetry={() => void featured.refetch()} />;
  }

  return (
    <div className="space-y-10">
      {/* Featured */}
      {featured.isLoading ? (
        <Skeleton className="h-[340px] w-full rounded-xl sm:h-[420px]" />
      ) : hero ? (
        <section aria-label="Phim nổi bật" className="relative overflow-hidden rounded-xl border border-border bg-card">
          {/* Nen am mo (blur) tu chinh anh bia — poster chinh van hien thi tron ven ben duoi */}
          {hero.coverUrl && (
            <img src={hero.coverUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-md" />
          )}
          <div className="absolute inset-0 bg-gradient-to-r from-background/95 via-background/70 to-background/30" />
          <div className="relative flex items-center gap-5 p-5 sm:gap-8 sm:p-8">
            {hero.coverUrl ? (
              <div className="w-32 shrink-0 overflow-hidden rounded-lg border border-border shadow-lg sm:w-48">
                <img src={hero.coverUrl} alt={`Poster ${hero.title}`} className="aspect-[2/3] h-full w-full object-cover" />
              </div>
            ) : (
              <div className="flex aspect-[2/3] w-32 shrink-0 items-center justify-center rounded-lg border border-border bg-muted p-3 text-center text-sm font-semibold sm:w-48">
                {hero.title}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Cinema · Nổi bật</p>
              <h1 className="mt-2 line-clamp-2 text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl">
                {hero.title}
              </h1>
              <p className="mt-2 line-clamp-3 max-w-xl text-sm text-muted-foreground sm:text-base">
                {hero.description || hero.genres.join(" · ")}
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <a
                  href={`#/cinema/series/${hero.id}`}
                  className="press-feedback inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <Play className="h-4.5 w-4.5 fill-current" aria-hidden />
                  Xem ngay
                </a>
                <span className="text-sm text-muted-foreground">
                  {hero.episodeCount} tập{hero.releaseYear ? ` · ${hero.releaseYear}` : ""}
                </span>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <EmptyState icon={Clapperboard} title="Chưa có phim nào" description="Khi bạn nhập bộ phim đầu tiên, chúng sẽ xuất hiện tại đây." />
      )}

      {/* Dang xem */}
      {cont.length > 0 && (
        <section aria-label="Đang xem">
          <SectionTitle title="Đang xem" href="/cinema/history" />
          <div className="scrollbar-none -mx-3 flex snap-x gap-3 overflow-x-auto px-3 pb-1 sm:-mx-4 sm:px-4 md:mx-0 md:px-0">
            {cont.map((item) => (
              <a
                key={item.episodeId}
                href={`#/cinema/watch/${item.seriesId}/${item.episodeId}`}
                className="press-feedback group w-60 shrink-0 snap-start focus-visible:outline-none"
              >
                <div className="relative aspect-video overflow-hidden rounded-lg border border-border bg-muted">
                  {(item.thumbnailUrl || item.coverUrl) && (
                    <img src={item.thumbnailUrl || item.coverUrl || ""} alt="" loading="lazy" className="h-full w-full object-cover" />
                  )}
                  <span className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20">
                    <span className="block h-full bg-primary" style={{ width: `${Math.min(100, item.percent)}%` }} />
                  </span>
                  <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/90 text-primary-foreground">
                      <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden />
                    </span>
                  </span>
                </div>
                <p className="mt-1.5 line-clamp-1 text-sm font-semibold group-hover:text-primary">{item.title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  Tập {item.episodeNumber} · còn {formatDuration(Math.max(0, item.durationSec - item.positionSec))}
                </p>
              </a>
            ))}
          </div>
        </section>
      )}

      {/* Moi cap nhat */}
      {rest.length > 0 && (
        <section aria-label="Mới cập nhật">
          <SectionTitle title="Mới cập nhật" href="/cinema/library" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-6">
            {rest.map((s) => (
              <PosterCard key={s.id} series={s} />
            ))}
          </div>
        </section>
      )}

      {/* Kham pha the loai */}
      {(genres.data?.items ?? []).length > 0 && (
        <section aria-label="Khám phá thể loại">
          <SectionTitle title="Khám phá thể loại" />
          <div className="flex flex-wrap gap-2">
            {(genres.data?.items ?? []).map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => navigate(`/cinema/library?genre=${encodeURIComponent(g.name)}`)}
                className="press-feedback inline-flex items-center gap-1 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm font-medium transition-colors hover:border-primary/50 hover:text-primary"
              >
                {g.name}
                <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
