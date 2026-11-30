"use client";

import { BookOpen, ChevronRight, Clock, Compass, Heart, LibraryBig, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SectionHeader } from "@/components/common/section-header";
import { EmptyState } from "@/components/common/states";
import { CoverImage } from "@/components/manga/cover-image";
import { MangaGrid } from "@/components/manga/manga-card";
import { useDashboard, useGenres, useMangas } from "@/hooks/queries";
import { navigate } from "@/lib/client/hash-router";
import { useAuthStore } from "@/store/auth-store";
import { formatRelativeTime } from "@/utils/format";

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Chào buổi sáng";
  if (h < 18) return "Chào buổi chiều";
  return "Chào buổi tối";
}

// ------------------------------------------------------------
// Tiếp tục đọc — section quan trọng nhất của trang chủ.
// Card ngang cuộn được: bìa + chương + tiến độ + đọc tiếp,
// tiếp tục CHÍNH XÁC từ vị trí đã lưu (query ?page=).
// ------------------------------------------------------------
function ContinueReading() {
  const { data, isLoading } = useDashboard();

  if (isLoading) {
    return (
      <section aria-label="Tiếp tục đọc" className="space-y-3">
        <Skeleton className="h-6 w-36" />
        <div className="flex gap-3 overflow-hidden">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-40 w-64 shrink-0 rounded-xl sm:h-44 sm:w-72" />
          ))}
        </div>
      </section>
    );
  }

  const items = data?.continueReading ?? [];
  if (items.length === 0) return null;

  return (
    <section aria-label="Tiếp tục đọc" className="space-y-3">
      <SectionHeader icon={Clock} title="Tiếp tục đọc" />
      <div
        className="scrollbar-none -mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-1 [mask-image:linear-gradient(to_right,transparent,black_8px,black_calc(100%-8px),transparent)] sm:-mx-4 sm:px-4 md:mx-0 md:px-0 md:[mask-image:none]"
        role="list"
        aria-label="Danh sách truyện đang đọc"
      >
        {items.map((item) => {
          const percent = Math.min(100, (item.pageNumber / Math.max(1, item.pageCount)) * 100);
          return (
            <a
              key={`${item.mangaId}-${item.chapterId}`}
              href={`#/reader/${item.mangaId}/${item.chapterId}?page=${item.pageNumber}`}
              role="listitem"
              aria-label={`Đọc tiếp ${item.mangaTitle} — chương ${item.chapterNumber}, trang ${item.pageNumber}/${item.pageCount}`}
              className="press-feedback group flex w-60 shrink-0 snap-start gap-3 rounded-xl border bg-card p-2.5 transition-colors hover:border-primary/40 sm:w-72 sm:p-3"
            >
              <div className="relative h-[108px] w-[72px] shrink-0 overflow-hidden rounded-lg bg-muted sm:h-24 sm:w-16">
                <CoverImage src={item.coverUrl} alt={`Bìa ${item.mangaTitle}`} />
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-snug group-hover:text-primary">
                  {item.mangaTitle}
                </p>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  Chương {item.chapterNumber}
                  {item.chapterTitle ? ` — ${item.chapterTitle}` : ""}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {formatRelativeTime(item.updatedAt)}
                </p>
                <div className="mt-auto space-y-1.5 pt-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono tabular-nums text-primary">
                      {item.pageNumber}/{item.pageCount}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-[width]"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                    <ChevronRight className="h-3 w-3" aria-hidden />
                    Đọc tiếp
                  </span>
                </div>
              </div>
            </a>
          );
        })}
      </div>
    </section>
  );
}

// ------------------------------------------------------------
// Khám phá thư viện — chip thể loại thật từ dữ liệu.
// ------------------------------------------------------------
function DiscoverGenres() {
  const { data, isLoading } = useGenres();
  if (isLoading) {
    return (
      <section aria-label="Khám phá thư viện" className="space-y-3">
        <Skeleton className="h-6 w-40" />
        <div className="flex flex-wrap gap-1.5">
          {Array.from({ length: 10 }).map((_, i) => (
            <Skeleton key={i} className="h-7 w-20 rounded-full" />
          ))}
        </div>
      </section>
    );
  }
  const genres = (data?.genres ?? []).filter((g) => g.mangaCount > 0);
  if (genres.length === 0) return null;

  return (
    <section aria-label="Khám phá thư viện" className="space-y-3">
      <SectionHeader
        icon={Compass}
        title="Khám phá thư viện"
        actionLabel="Thư viện"
        onAction={() => navigate("/library")}
      />
      <div className="flex flex-wrap gap-1.5">
        {genres.slice(0, 18).map((g) => (
          <a
            key={g.id}
            href={`#/library?genres=${encodeURIComponent(g.name)}`}
            className="press-feedback inline-flex items-center gap-1.5 rounded-full border border-foreground/15 bg-card px-3 py-1.5 text-xs font-medium text-foreground/90 transition-colors hover:border-primary/45 hover:text-primary"
          >
            {g.name}
            <span className="rounded-full bg-muted px-1.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
              {g.mangaCount}
            </span>
          </a>
        ))}
      </div>
    </section>
  );
}

/**
 * Trang chủ của độc giả — KHÔNG phải dashboard quản trị.
 * Ưu tiên: Tiếp tục đọc → Khám phá → Truyện mới thêm → Mới cập nhật → Yêu thích.
 */
export function HomeView() {
  const { data: dashboard, isLoading } = useDashboard();
  const user = useAuthStore((s) => s.user);
  const name = user?.email?.split("@")[0] ?? "";

  // Truyện mới cập nhật (chương mới) + Yêu thích gần đây — dữ liệu thật
  const { data: updatedData, isLoading: updatedLoading } = useMangas({
    sort: "updatedAt",
    order: "desc",
    page: 1,
    pageSize: 12,
  });
  const { data: favoritesData, isLoading: favoritesLoading } = useMangas({
    favorites: true,
    sort: "updatedAt",
    order: "desc",
    page: 1,
    pageSize: 12,
  });

  const recentlyAdded = dashboard?.recentlyAdded ?? [];
  const updatedItems = updatedData?.items ?? [];
  const favoriteItems = favoritesData?.items ?? [];
  const libraryEmpty = !isLoading && dashboard && dashboard.mangaCount === 0;

  return (
    <div className="space-y-8">
      {/* Lời chào gọn */}
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-extrabold tracking-tight sm:text-2xl">
            {greeting()}
            {name ? <span className="text-primary"> {name}</span> : null}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {dashboard
              ? `${dashboard.mangaCount.toLocaleString("vi-VN")} truyện · ${dashboard.chapterCount.toLocaleString("vi-VN")} chương`
              : "Đang tải…"}
          </p>
        </div>
      </div>

      {/* Thư viện trống — chào mừng lần đầu */}
      {libraryEmpty ? (
        <EmptyState
          mascot="sitting"
          title="Thư viện đang trống"
          description="Nhập nhiều truyện cùng lúc chỉ bằng một thư mục — mỗi thư mục con là một bộ truyện."
          action={
            <Button className="gap-2" onClick={() => navigate("/admin/upload")}>
              <LibraryBig className="h-4 w-4" aria-hidden />
              Thêm truyện đầu tiên
            </Button>
          }
        />
      ) : (
        <>
          <ContinueReading />
          <DiscoverGenres />

          {/* Truyện mới thêm */}
          {isLoading ? (
            <section aria-label="Truyện mới thêm" className="space-y-3">
              <Skeleton className="h-6 w-36" />
              <MangaGridSkeleton />
            </section>
          ) : recentlyAdded.length > 0 ? (
            <section aria-label="Truyện mới thêm" className="space-y-3">
              <SectionHeader
                icon={Sparkles}
                title="Truyện mới thêm"
                actionLabel="Xem tất cả"
                onAction={() => navigate("/library?sort=createdAt&order=desc")}
              />
              <MangaGrid mangas={recentlyAdded} />
            </section>
          ) : null}

          {/* Truyện mới cập nhật */}
          {updatedLoading ? (
            recentlyAdded.length > 0 ? (
              <section aria-label="Truyện mới cập nhật" className="space-y-3">
                <Skeleton className="h-6 w-40" />
                <MangaGridSkeleton />
              </section>
            ) : null
          ) : updatedItems.length > 0 ? (
            <section aria-label="Truyện mới cập nhật" className="space-y-3">
              <SectionHeader
                icon={BookOpen}
                title="Truyện mới cập nhật"
                actionLabel="Xem tất cả"
                onAction={() => navigate("/library?sort=updatedAt&order=desc")}
              />
              <MangaGrid mangas={updatedItems} />
            </section>
          ) : null}

          {/* Yêu thích gần đây */}
          {favoritesLoading ? (
            favoriteItems.length > 0 ? (
              <section aria-label="Truyện yêu thích" className="space-y-3">
                <Skeleton className="h-6 w-36" />
                <MangaGridSkeleton />
              </section>
            ) : null
          ) : favoriteItems.length > 0 ? (
            <section aria-label="Truyện yêu thích" className="space-y-3">
              <SectionHeader
                icon={Heart}
                title="Yêu thích"
                actionLabel="Xem tất cả"
                onAction={() => navigate("/favorites")}
              />
              <MangaGrid mangas={favoriteItems} />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

export function MangaGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-4 min-[420px]:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="aspect-[2/3] rounded-xl" />
          <Skeleton className="h-3.5 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}
