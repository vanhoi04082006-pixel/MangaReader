"use client";

// Cinema Favorites + Watch History (thu vien ca nhan cua Cinema).

import { BookOpen, Clapperboard, Heart, History, LogOut, Play, Settings } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useContinueWatching, useVideoFavorites, useWatchHistory } from "@/hooks/queries";
import { PosterCard, SectionTitle, ThumbImage, formatDuration } from "@/features/cinema/cinema-shared";
import { formatDateTime } from "@/utils/format";
import { api } from "@/lib/client/api";
import { useAuthStore } from "@/store/auth-store";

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

/** Trang ca nhan Cinema (dong bo voi muc "Ca nhan" ben Manga): tai khoan, dang xem, yeu thich, lich su. */
export function CinemaAccount() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const me = useQuery({
    queryKey: ["auth-me-cinema"],
    queryFn: () => api.get<{ user: { email: string }; isAdmin: boolean }>("/api/auth/me"),
  });
  const continueWatching = useContinueWatching();
  const favorites = useVideoFavorites();
  const history = useWatchHistory(1, 10);

  const email = me.data?.user?.email ?? user?.email ?? "";
  const isAdmin = me.data?.isAdmin ?? false;
  const cont = continueWatching.data?.items ?? [];
  const favs = favorites.data?.items ?? [];
  const hist = history.data?.items ?? [];

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Cá nhân</h1>

      <section className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-5" aria-label="Thông tin tài khoản">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary text-lg font-bold text-primary-foreground" aria-hidden>
          {(email[0] ?? "A").toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold">{email || "Tài khoản"}</p>
          <p className="text-sm text-muted-foreground">
            {isAdmin ? "Quản trị viên" : "Thành viên"} · Dùng chung phiên đăng nhập với Manga
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href="#/profile" className="press-feedback inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-sm font-semibold transition-colors hover:border-primary/50 hover:text-primary">
            <BookOpen className="h-4 w-4" aria-hidden /> Trang cá nhân truyện
          </a>
          <a href="#/settings" className="press-feedback inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-sm font-semibold transition-colors hover:border-primary/50 hover:text-primary">
            <Settings className="h-4 w-4" aria-hidden /> Cài đặt ứng dụng
          </a>
          <Button variant="outline" size="sm" className="gap-2" onClick={() => void logout()}>
            <LogOut className="h-4 w-4" aria-hidden /> Đăng xuất
          </Button>
        </div>
      </section>

      <section aria-label="Đang xem">
        <SectionTitle title="Đang xem" href="/cinema/history" />
        {continueWatching.isLoading ? (
          <Skeleton className="h-28 w-full rounded-lg" />
        ) : cont.length === 0 ? (
          <EmptyState icon={History} title="Chưa xem dở tập nào" description="Tiến độ xem phim sẽ hiển thị tại đây để xem tiếp đúng chỗ." compact />
        ) : (
          <div className="scrollbar-none -mx-3 flex snap-x gap-3 overflow-x-auto px-3 pb-1 sm:-mx-4 sm:px-4 md:mx-0 md:px-0">
            {cont.map((item) => (
              <a key={item.episodeId} href={`#/cinema/watch/${item.seriesId}/${item.episodeId}`} className="press-feedback group w-60 shrink-0 snap-start">
                <div className="relative aspect-video overflow-hidden rounded-lg border border-border bg-black">
                  {(item.thumbnailUrl || item.coverUrl) && (
                    <ThumbImage src={item.thumbnailUrl || item.coverUrl || ""} />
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
                <p className="mt-1.5 line-clamp-1 text-sm font-semibold group-hover:text-primary">{item.title} - Tập {item.episodeNumber}</p>
                <p className="truncate text-xs text-muted-foreground">
                  còn {formatDuration(Math.max(0, item.durationSec - item.positionSec))}
                </p>
              </a>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Phim yêu thích">
        <SectionTitle title="Yêu thích" href="/cinema/favorites" />
        {favorites.isLoading ? (
          <Skeleton className="h-40 w-full rounded-lg" />
        ) : favs.length === 0 ? (
          <EmptyState icon={Heart} title="Chưa có phim yêu thích" description="Bấm trái tim ở trang chi tiết phim để lưu tại đây." compact />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-6">
            {favs.slice(0, 6).map((s) => (
              <PosterCard key={s.id} series={s} />
            ))}
          </div>
        )}
      </section>

      <section aria-label="Lịch sử xem">
        <SectionTitle title="Lịch sử xem gần đây" href="/cinema/history" />
        {history.isLoading ? (
          <Skeleton className="h-24 w-full rounded-lg" />
        ) : hist.length === 0 ? (
          <EmptyState icon={Clapperboard} title="Chưa có lịch sử xem" description="Các tập bạn đã mở sẽ được ghi lại tại đây." compact />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {hist.slice(0, 5).map((item) => (
              <li key={item.id}>
                <a href={`#/cinema/watch/${item.seriesId}/${item.episodeId}`} className="flex items-center gap-3 p-3 transition-colors hover:bg-accent/50">
                  <span className="relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-black">
                    {item.thumbnailUrl ? (
                      <ThumbImage src={item.thumbnailUrl} />
                    ) : (
                      <span className="flex h-full items-center justify-center"><Clapperboard className="h-4 w-4 text-muted-foreground" aria-hidden /></span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{item.title} - Tập {item.episodeNumber}</span>
                    {item.episodeTitle && item.episodeTitle.toLowerCase() !== `tập ${item.episodeNumber}` ? (
                      <span className="block truncate text-xs text-muted-foreground">{item.episodeTitle}</span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{formatDateTime(item.watchedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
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
                <span className="relative h-14 w-24 shrink-0 overflow-hidden rounded-md bg-black sm:h-16 sm:w-28">
                  {item.thumbnailUrl ? (
                    <ThumbImage src={item.thumbnailUrl} />
                  ) : (
                    <span className="flex h-full items-center justify-center"><Clapperboard className="h-5 w-5 text-muted-foreground" aria-hidden /></span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{item.title} - Tập {item.episodeNumber}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {item.episodeTitle && item.episodeTitle.toLowerCase() !== `tập ${item.episodeNumber}` ? `${item.episodeTitle}` : ""}
                    {item.durationSec ? `${item.episodeTitle && item.episodeTitle.toLowerCase() !== `tập ${item.episodeNumber}` ? " · " : ""}${formatDuration(item.durationSec)}` : ""}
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
