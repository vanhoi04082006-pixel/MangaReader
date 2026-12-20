"use client";

// Cinema Series Detail — backdrop tu poster, meta, Xem ngay/Tiep tuc, yeu thich, danh sach tap 16:9.

import { useMemo } from "react";
import { Check, Heart, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { BackButton } from "@/components/common/back-button";
import { api } from "@/lib/client/api";
import { useContinueWatching, useVideoFavorites, useVideoSeriesDetail } from "@/hooks/queries";
import { toastMutationError } from "@/hooks/queries";
import { EpisodeCard } from "@/features/cinema/cinema-shared";
import { RatingStars } from "@/features/community/rating-stars";
import { CommentsSection } from "@/features/community/comments-section";
import { FollowButton } from "@/features/community/follow-button";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";

const STATUS_LABEL: Record<string, string> = {
  ONGOING: "Đang ra",
  COMPLETED: "Hoàn thành",
  HIATUS: "Tạm dừng",
  DROPPED: "Ngừng làm",
};

export function CinemaDetail({ seriesId }: { seriesId: string }) {
  const qc = useQueryClient();
  const detail = useVideoSeriesDetail(seriesId);
  const favorites = useVideoFavorites();
  const continueWatching = useContinueWatching();

  const isFav = useMemo(
    () => (favorites.data?.items ?? []).some((s) => s.id === seriesId),
    [favorites.data, seriesId]
  );
  const progressByEpisode = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of continueWatching.data?.items ?? []) m.set(c.episodeId, c.percent);
    return m;
  }, [continueWatching.data]);

  const toggleFav = async () => {
    try {
      const res = await api.post<{ favorited: boolean }>(`/api/video/series/${seriesId}/favorite`, {});
      toast.success(res.favorited ? "Đã thêm vào yêu thích" : "Đã bỏ yêu thích");
      void qc.invalidateQueries({ queryKey: ["video-favorites"] });
    } catch (e) {
      toastMutationError(e, "Thao tác yêu thích thất bại.");
    }
  };

  if (detail.isError) {
    return <ErrorState message="Không tải được thông tin bộ phim." onRetry={() => void detail.refetch()} />;
  }
  if (detail.isLoading || !detail.data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-[300px] w-full rounded-xl" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="aspect-video w-full rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  const s = detail.data;
  const episodes = s.episodes.filter((e) => e.processingStatus === "READY");
  const firstEp = episodes[0];
  const resumeTarget = (continueWatching.data?.items ?? []).find(
    (c) => c.seriesId === seriesId && episodes.some((e) => e.id === c.episodeId)
  );

  return (
    <div className="space-y-8">
      <BackButton fallback="/cinema" />
      <section className="relative overflow-hidden rounded-xl border border-border" aria-label={s.title}>
        {s.coverUrl && (
          <img src={s.coverUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-35 blur-[2px]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/70 to-transparent" />
        <div className="relative flex flex-col gap-5 p-5 sm:flex-row sm:p-7">
          <div className="w-36 shrink-0 sm:w-44">
            <div className="aspect-[2/3] overflow-hidden rounded-lg border border-border bg-muted shadow-lg">
              {s.coverUrl ? (
                <img src={s.coverUrl} alt={`Poster ${s.title}`} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center p-3 text-center text-sm text-muted-foreground">{s.title}</div>
              )}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl">{s.title}</h1>
            {s.alternativeTitles && <p className="mt-1 text-sm text-muted-foreground">{s.alternativeTitles}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary">{STATUS_LABEL[s.status] ?? s.status}</Badge>
              {s.releaseYear && <Badge variant="outline">{s.releaseYear}</Badge>}
              <span className="text-sm text-muted-foreground">{episodes.length} tập</span>
              {s.genres.map((g) => (
                <a
                  key={g}
                  href={`#/cinema/library?genre=${encodeURIComponent(g)}`}
                  className="press-feedback rounded-full border bg-card px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                  title={`Xem phim thể loại ${g}`}
                >
                  {g}
                </a>
              ))}
            </div>
            {s.description && <p className="mt-3 max-w-2xl whitespace-pre-line text-sm leading-relaxed text-foreground/90">{s.description}</p>}
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {resumeTarget ? (
                <a
                  href={`#/cinema/watch/${seriesId}/${resumeTarget.episodeId}`}
                  className="press-feedback inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <Play className="h-4.5 w-4.5 fill-current" aria-hidden />
                  Xem tiếp tập {resumeTarget.episodeNumber}
                </a>
              ) : firstEp ? (
                <a
                  href={`#/cinema/watch/${seriesId}/${firstEp.id}`}
                  className="press-feedback inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <Play className="h-4.5 w-4.5 fill-current" aria-hidden />
                  Xem ngay
                </a>
              ) : null}
              <Button variant="outline" size="sm" className="gap-2" onClick={() => void toggleFav()} aria-pressed={isFav}>
                <Heart className={`h-4 w-4 ${isFav ? "fill-primary text-primary" : ""}`} aria-hidden />
                {isFav ? "Đã yêu thích" : "Yêu thích"}
              </Button>
              <FollowButton targetType="video_series" targetId={seriesId} />
            </div>
            <RatingStars targetType="video_series" targetId={seriesId} className="mt-3" />
          </div>
        </div>
      </section>

      <section aria-label="Danh sách tập">
        <h2 className="mb-3 text-lg font-bold tracking-tight">Danh sách tập</h2>
        {episodes.length === 0 ? (
          <EmptyState title="Chưa có tập nào sẵn sàng" description="Các tập đang được xử lý hoặc chưa được xuất bản." compact />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4">
            {episodes.map((e) => (
              <div key={e.id} className="relative">
                <EpisodeCard episode={e} watchedPercent={progressByEpisode.get(e.id)} />
                {progressByEpisode.has(e.id) && (
                  <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground" aria-label="Đã xem một phần">
                    <Check className="h-3 w-3" aria-hidden />
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <CommentsSection targetType="video_series" targetId={seriesId} />
    </div>
  );
}
