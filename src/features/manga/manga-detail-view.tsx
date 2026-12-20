"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  Heart,
  Layers,
  Play,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/common/states";
import { BackButton } from "@/components/common/back-button";
import { Pagination } from "@/components/common/pagination";
import { ProgressBar } from "@/components/common/progress-bar";
import { CoverImage } from "@/components/manga/cover-image";
import { RatingStars } from "@/features/community/rating-stars";
import { CommentsSection } from "@/features/community/comments-section";
import { FollowButton } from "@/features/community/follow-button";
import { STATUS_LABELS } from "@/components/manga/manga-card";
import {
  useManga,
  useChapters,
  useToggleFavorite,
} from "@/hooks/queries";
import { api } from "@/lib/client/api";
import { navigate } from "@/lib/client/hash-router";
import type { ChapterDto } from "@/types";
import { formatBytes, formatRelativeTime } from "@/utils/format";
import { cn } from "@/lib/utils";

// =============================================================
// Trang chi tiết truyện — BẢN READER.
// Không chứa công cụ CRUD quản trị (nằm ở #/admin/mangas/:id).
// =============================================================

/** Đánh dấu chương đã đọc từ lịch sử THẬT — endpoint riêng theo truyện,
 *  KHÔNG cap 100 mục như /api/history (chương đã đọc cũ không mất dấu).
 *  Query key nằm dưới prefix ["history"] để invalidateHistory()
 *  (gọi sau khi lưu tiến độ ở reader) tự refresh dấu đã đọc. */
function useReadChapterIds(mangaId: string): Set<string> {
  const { data } = useQuery({
    queryKey: ["history", "read-chapter-ids", mangaId],
    queryFn: () => api.get<{ chapterIds: string[] }>(`/api/mangas/${mangaId}/read-chapter-ids`),
    staleTime: 60_000,
  });
  return useMemo(() => new Set(data?.chapterIds ?? []), [data]);
}

function MangaDetailSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-6 md:flex-row">
        <Skeleton className="mx-auto h-72 w-48 rounded-xl md:mx-0 md:h-96 md:w-64" />
        <div className="flex-1 space-y-4">
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-5 w-1/3" />
          <div className="flex gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-20 rounded-full" />
            ))}
          </div>
          <Skeleton className="h-20 w-full" />
          <div className="flex gap-2">
            <Skeleton className="h-10 w-32 rounded-full" />
            <Skeleton className="h-10 w-32 rounded-full" />
          </div>
        </div>
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

export function MangaDetailView({ mangaId }: { mangaId: string }) {
  const { data: manga, isLoading, isError, error, refetch } = useManga(mangaId);
  const [chapterSort, setChapterSort] = useState<"asc" | "desc">("desc");
  const [chapterPage, setChapterPage] = useState(1);
  const [chapterSearch, setChapterSearch] = useState("");

  // Debounce từ khóa tìm kiếm (tránh bắn request mỗi phím gõ)
  const [chapterSearchDebounced, setChapterSearchDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setChapterSearchDebounced(chapterSearch), 300);
    return () => clearTimeout(t);
  }, [chapterSearch]);

  // Tìm kiếm TOÀN BỘ chương server-side: reset về trang 1 khi từ khóa/thứ tự đổi
  useEffect(() => {
    setChapterPage(1);
  }, [chapterSearchDebounced, chapterSort]);

  const { data: chaptersData, isLoading: chaptersLoading } = useChapters(
    mangaId,
    chapterSort,
    chapterPage,
    50,
    chapterSearchDebounced
  );

  // Reset trạng thái danh sách chương khi đổi truyện (hash-edit giữa 2 truyện
  // không remount view — giữ bộ lọc/từ khóa cũ sẽ gây hiểu nhầm)
  useEffect(() => {
    setChapterPage(1);
    setChapterSearch("");
  }, [mangaId]);

  // Kẹp trang khi tổng số trang giảm (xóa chương ở trang cuối)
  const chapterTotalPages = chaptersData?.totalPages ?? 1;
  useEffect(() => {
    if (chapterPage > chapterTotalPages) setChapterPage(Math.max(1, chapterTotalPages));
  }, [chapterTotalPages, chapterPage]);

  const toggleFavorite = useToggleFavorite();
  const readChapterIds = useReadChapterIds(mangaId);

  // Chương đầu tiên THẬT SỰ (số nhỏ nhất natural order) — dùng cho "Đọc từ đầu"
  const { data: firstChapterData } = useChapters(mangaId, "asc", 1, 1);
  const firstChapter = firstChapterData?.items[0] ?? null;

  if (isError) {
    return (
      <ErrorState
        title="Không tải được truyện"
        message={(error as Error)?.message ?? "Truyện có thể đã bị xóa."}
        onRetry={() => void refetch()}
      />
    );
  }

  if (isLoading || !manga) {
    return (
      <>
        <BackButton fallback="/library" />
        <MangaDetailSkeleton />
      </>
    );
  }

  const continueChapterId = manga.progress?.chapterId ?? null;
  const continueChapterNumber = manga.progress?.chapterNumber ?? null;
  const progressPercent =
    manga.progress && manga.progress.pageCount > 0
      ? Math.min(100, (manga.progress.pageNumber / manga.progress.pageCount) * 100)
      : 0;

  // Tìm kiếm đã lọc SERVER-SIDE (toàn bộ chương của truyện, không chỉ
  // trang hiện tại) — items là kết quả đã khớp từ khóa + phân trang đúng.
  const visibleChapters = chaptersData?.items ?? [];

  const primaryAction = () => {
    if (manga.chapterCount === 0) return null;
    if (continueChapterId) {
      return (
        <Button
          className="h-11 gap-2 rounded-full px-5 font-semibold"
          onClick={() => navigate(`/reader/${manga.id}/${continueChapterId}`)}
        >
          <Play className="h-4 w-4" aria-hidden />
          Đọc tiếp — Ch. {continueChapterNumber}
        </Button>
      );
    }
    if (firstChapter) {
      return (
        <Button
          className="h-11 gap-2 rounded-full px-5 font-semibold"
          onClick={() => navigate(`/reader/${manga.id}/${firstChapter.id}`)}
        >
          <Play className="h-4 w-4" aria-hidden />
          Đọc từ đầu
        </Button>
      );
    }
    return null;
  };

  return (
    <div className="space-y-8">
      <BackButton fallback="/library" />

      {/* Hero: bìa + backdrop mờ + thông tin */}
      <div className="relative">
        {manga.coverUrl && (
          <div
            aria-hidden
            className="absolute inset-x-0 -top-6 h-72 overflow-hidden rounded-3xl opacity-20 blur-2xl saturate-150"
          >
            <img src={manga.coverUrl} alt="" className="h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-b from-transparent to-background" />
          </div>
        )}

        <div className="relative flex flex-col gap-5 md:flex-row md:gap-8">
          <div className="mx-auto w-40 shrink-0 sm:w-48 md:mx-0 md:w-56 lg:w-60">
            <div className="relative aspect-[2/3] overflow-hidden rounded-xl border shadow-xl">
              <CoverImage src={manga.coverUrl} alt={`Bìa ${manga.title}`} />
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-3.5 md:pt-2">
            <div>
              <h1 className="text-2xl font-extrabold leading-tight tracking-tight md:text-3xl">
                {manga.title}
              </h1>
              {manga.alternativeTitles && (
                <p className="mt-1 text-sm text-muted-foreground">{manga.alternativeTitles}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {manga.author && (
                <span>
                  Tác giả <span className="font-medium text-foreground">{manga.author}</span>
                </span>
              )}
              {manga.artist && (
                <span>
                  Họa sĩ <span className="font-medium text-foreground">{manga.artist}</span>
                </span>
              )}
              {manga.publicationYear && <span>Năm {manga.publicationYear}</span>}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Badge className="gap-1.5 bg-primary/15 text-primary hover:bg-primary/15">
                {STATUS_LABELS[manga.status]}
              </Badge>
              {manga.genres.map((g) => (
                <a
                  key={g}
                  href={`#/library?genres=${encodeURIComponent(g)}`}
                  className="press-feedback rounded-full border bg-card px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                  title={`Xem truyện thể loại ${g}`}
                >
                  {g}
                </a>
              ))}
            </div>

            <RatingStars targetType="manga" targetId={mangaId} className="mt-3" />

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5" aria-hidden />
                <span className="tabular-nums">{manga.chapterCount}</span> chương
              </span>
              <span className="flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5" aria-hidden />
                <span className="tabular-nums">{manga.pageCount.toLocaleString("vi-VN")}</span> trang
              </span>
              <span className="tabular-nums">{formatBytes(manga.sizeBytes)}</span>
              <span className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden />
                {formatRelativeTime(manga.updatedAt)}
              </span>
            </div>

            {/* Hành động chính */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {primaryAction()}
              {continueChapterId && firstChapter && (
                <Button
                  variant="outline"
                  className="h-11 gap-2 rounded-full px-5"
                  onClick={() => navigate(`/reader/${manga.id}/${firstChapter.id}`)}
                >
                  Đọc từ đầu
                </Button>
              )}
              <Button
                variant="outline"
                className={cn(
                  "h-11 gap-2 rounded-full px-5",
                  manga.isFavorite && "border-primary/45 text-primary"
                )}
                onClick={() => toggleFavorite.mutate(manga.id)}
                aria-pressed={manga.isFavorite}
                aria-label="Yêu thích"
              >
                <Heart className={cn("h-4 w-4", manga.isFavorite && "fill-current")} aria-hidden />
                <span className="hidden sm:inline">
                  {manga.isFavorite ? "Đã yêu thích" : "Yêu thích"}
                </span>
              </Button>
              <FollowButton targetType="manga" targetId={mangaId} />
            </div>

            {/* Tiến độ đang đọc */}
            {manga.progress && (
              <div className="max-w-md rounded-xl border bg-card/70 px-4 py-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    Đang đọc chương{" "}
                    <span className="font-semibold text-foreground">
                      {manga.progress.chapterNumber}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-primary">
                    {manga.progress.pageNumber}/{manga.progress.pageCount}
                  </span>
                </div>
                <ProgressBar
                  value={progressPercent}
                  className="mt-2"
                  label="Tiến độ chương đang đọc"
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  {formatRelativeTime(manga.progress.updatedAt)}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mô tả mở rộng được */}
      {manga.description && <Description text={manga.description} />}

      {/* Danh sách chương */}
      <section aria-label="Danh sách chương">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold tracking-tight">
            Chương{" "}
            <span className="text-sm font-normal text-muted-foreground">
              ({(chaptersData?.total ?? 0).toLocaleString("vi-VN")})
            </span>
          </h2>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={chapterSearch}
                onChange={(e) => setChapterSearch(e.target.value)}
                placeholder="Tìm chương…"
                className="h-8 w-36 rounded-full border-transparent bg-muted/70 pl-8 text-xs focus-visible:bg-background sm:w-44"
                aria-label="Tìm chương"
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-full px-3"
              onClick={() => setChapterSort((s) => (s === "asc" ? "desc" : "asc"))}
              aria-label={chapterSort === "asc" ? "Đang xếp tăng dần" : "Đang xếp giảm dần"}
            >
              {chapterSort === "asc" ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
              )}
              {chapterSort === "asc" ? "Tăng dần" : "Giảm dần"}
            </Button>
          </div>
        </div>

        {chaptersLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-[62px] rounded-xl" />
            ))}
          </div>
        ) : chaptersData && chaptersData.items.length > 0 ? (
          <>
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {visibleChapters.map((c) => (
                <ChapterRow
                  key={c.id}
                  chapter={c}
                  mangaId={manga.id}
                  isRead={readChapterIds.has(c.id)}
                  isCurrent={continueChapterId === c.id}
                />
              ))}
              {visibleChapters.length === 0 && (
                <li className="px-4 py-8 text-center text-sm text-muted-foreground">
                  Không có chương nào khớp "{chapterSearch}".
                </li>
              )}
            </ul>

            {chaptersData.totalPages > 1 && (
              <Pagination
                page={chapterPage}
                totalPages={chaptersData.totalPages}
                onChange={setChapterPage}
              />
            )}
          </>
        ) : (
          <EmptyState
            mascot="book"
            title="Chưa có chương nào"
            description="Truyện chưa được thêm chương — kiểm tra lại sau."
          />
        )}
      </section>

      <CommentsSection targetType="manga" targetId={mangaId} />

      {/* Sticky bottom action (mobile): đọc ngay không cần cuộn lên đầu */}
      {primaryAction() && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom,0px))] z-20 px-3 md:hidden">
          <div className="pointer-events-auto mx-auto max-w-md">{primaryAction()}</div>
        </div>
      )}
    </div>
  );
}

function Description({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 280;
  const display = expanded || !isLong ? text : `${text.slice(0, 280)}…`;
  return (
    <div className="max-w-3xl">
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
        {display}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 text-xs font-semibold text-primary hover:underline"
          aria-expanded={expanded}
        >
          {expanded ? "Thu gọn" : "Xem thêm"}
        </button>
      )}
    </div>
  );
}

function ChapterRow({
  chapter,
  mangaId,
  isRead,
  isCurrent,
}: {
  chapter: ChapterDto;
  mangaId: string;
  isRead: boolean;
  isCurrent: boolean;
}) {
  const disabled = chapter.pageCount === 0;
  return (
    <li>
      <a
        href={disabled ? undefined : `#/reader/${mangaId}/${chapter.id}`}
        className={cn(
          "flex items-center gap-3 px-4 py-3 transition-colors",
          disabled ? "cursor-not-allowed opacity-55" : "hover:bg-accent/40",
          isCurrent && "bg-primary/8"
        )}
        aria-current={isCurrent ? "true" : undefined}
        aria-label={
          disabled
            ? `Chương ${chapter.chapterNumber} — chưa có trang`
            : `Đọc chương ${chapter.chapterNumber}`
        }
      >
        <span
          className={cn(
            "w-12 shrink-0 font-mono text-sm font-bold tabular-nums sm:w-14",
            isCurrent ? "text-primary" : isRead ? "text-muted-foreground/70" : "text-primary/90"
          )}
        >
          {chapter.chapterNumber}
        </span>
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "truncate text-sm font-medium",
              isRead && !isCurrent && "text-muted-foreground/80"
            )}
          >
            {chapter.title ?? `Chương ${chapter.chapterNumber}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {chapter.pageCount > 0 ? (
              <>
                <span className="tabular-nums">{chapter.pageCount}</span> trang
                <span className="opacity-40"> · </span>
                {formatBytes(chapter.sizeBytes)}
              </>
            ) : (
              <span className="text-amber-500">Chưa có trang</span>
            )}
          </p>
        </div>
        {isCurrent ? (
          <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold text-primary">
            Đang đọc
          </span>
        ) : isRead ? (
          <span className="shrink-0 text-[10px] font-medium text-muted-foreground">Đã đọc</span>
        ) : null}
      </a>
    </li>
  );
}
