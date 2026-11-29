"use client";

import { useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  ImageUp,
  Layers,
  MoreVertical,
  Pencil,
  Play,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Pagination } from "@/components/common/pagination";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { CoverImage } from "@/components/manga/cover-image";
import { STATUS_LABELS } from "@/components/manga/manga-card";
import { MangaFormDialog } from "@/features/manga/manga-form-dialog";
import { ChapterFormDialog } from "@/features/manga/chapter-form-dialog";
import { ChapterPagesDialog } from "@/features/manga/chapter-pages-dialog";
import {
  useManga,
  useChapters,
  useDeleteManga,
  useDeleteChapter,
  useToggleFavorite,
  toastMutationError,
} from "@/hooks/queries";
import { navigate } from "@/lib/client/hash-router";
import type { ChapterDto } from "@/types";
import { formatBytes, formatDate, formatNumber } from "@/utils/format";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// =============================================================
// Quản lý MỘT truyện — bản admin của trang chi tiết.
// Toàn bộ CRUD: sửa thông tin, xoá truyện, quản lý chương/trang,
// upload thêm trang, đặt bìa.
// =============================================================

export function AdminMangaManageView({ mangaId }: { mangaId: string }) {
  const { data: manga, isLoading, isError, error, refetch } = useManga(mangaId);
  const [chapterSort, setChapterSort] = useState<"asc" | "desc">("desc");
  const [chapterPage, setChapterPage] = useState(1);
  const { data: chaptersData, isLoading: chaptersLoading } = useChapters(
    mangaId,
    chapterSort,
    chapterPage,
    50
  );

  const [editOpen, setEditOpen] = useState(false);
  const [chapterFormOpen, setChapterFormOpen] = useState(false);
  const [editingChapter, setEditingChapter] = useState<ChapterDto | null>(null);
  const [pagesDialogChapter, setPagesDialogChapter] = useState<string | null>(null);
  const [confirmDeleteManga, setConfirmDeleteManga] = useState(false);
  const [deletingChapter, setDeletingChapter] = useState<ChapterDto | null>(null);

  const toggleFavorite = useToggleFavorite();
  const deleteManga = useDeleteManga();
  const deleteChapter = useDeleteChapter();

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
      <div className="space-y-6">
        <div className="flex flex-col gap-6 md:flex-row">
          <Skeleton className="mx-auto h-64 w-44 rounded-xl md:mx-0 md:h-80 md:w-56" />
          <div className="flex-1 space-y-4">
            <Skeleton className="h-9 w-2/3" />
            <Skeleton className="h-5 w-1/3" />
            <div className="flex gap-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-20 rounded-full" />
              ))}
            </div>
            <Skeleton className="h-24 w-full" />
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

  const continueChapterId = manga.progress?.chapterId ?? null;

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div className="relative">
        {manga.coverUrl && (
          <div
            aria-hidden
            className="absolute inset-x-0 -top-6 h-72 overflow-hidden rounded-3xl opacity-15 blur-2xl saturate-150"
          >
            <img src={manga.coverUrl} alt="" className="h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-b from-transparent to-background" />
          </div>
        )}

        <div className="relative flex flex-col gap-5 md:flex-row md:gap-8">
          <div className="mx-auto w-40 shrink-0 sm:w-48 md:mx-0 md:w-52">
            <div className="relative aspect-[2/3] overflow-hidden rounded-xl border shadow-lg">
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
              {manga.sourceUrl && (
                /^https?:\/\//i.test(manga.sourceUrl) ? (
                  <a
                    href={manga.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-xs text-primary hover:underline"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                    <span className="truncate">Nguồn: {manga.sourceUrl}</span>
                  </a>
                ) : (
                  // Không phải http(s) — hiển thị dạng text thuần (chống
                  // javascript: scheme từ metadata ZIP)
                  <span className="mt-1 flex max-w-full items-center gap-1 text-xs text-muted-foreground">
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                    <span className="truncate">Nguồn: {manga.sourceUrl}</span>
                  </span>
                )
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {manga.author && <span>Tác giả: <span className="font-medium text-foreground">{manga.author}</span></span>}
              {manga.artist && <span>Họa sĩ: <span className="font-medium text-foreground">{manga.artist}</span></span>}
              {manga.publicationYear && <span>Năm {manga.publicationYear}</span>}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Badge className="bg-primary/15 text-primary hover:bg-primary/15">
                {STATUS_LABELS[manga.status]}
              </Badge>
              {manga.genres.map((g) => (
                <Badge key={g} variant="secondary" className="font-normal">
                  {g}
                </Badge>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5" aria-hidden />
                <span className="tabular-nums">{manga.chapterCount}</span> chương
              </span>
              <span className="flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5" aria-hidden />
                <span className="tabular-nums">{formatNumber(manga.pageCount)}</span> trang
              </span>
              <span className="tabular-nums">{formatBytes(manga.sizeBytes)}</span>
            </div>

            {/* Hành động quản trị */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button className="h-10 gap-2 rounded-full px-4" onClick={() => setEditOpen(true)}>
                <Pencil className="h-4 w-4" aria-hidden />
                Sửa thông tin
              </Button>
              <Button
                variant="outline"
                className="h-10 gap-2 rounded-full px-4"
                onClick={() => navigate(`/admin/upload?manga=${manga.id}`)}
              >
                <ImageUp className="h-4 w-4" aria-hidden />
                Upload trang
              </Button>
              <Button
                variant="outline"
                className={cn("h-10 gap-2 rounded-full px-4", manga.isFavorite && "border-primary/45 text-primary")}
                onClick={() => toggleFavorite.mutate(manga.id)}
                aria-pressed={manga.isFavorite}
                aria-label="Yêu thích"
              >
                <Heart className={cn("h-4 w-4", manga.isFavorite && "fill-current")} aria-hidden />
                <span className="hidden sm:inline">{manga.isFavorite ? "Đã yêu thích" : "Yêu thích"}</span>
              </Button>
              <a
                href={firstChapter ? `#/reader/${manga.id}/${firstChapter.id}` : `#/manga/${manga.id}`}
                className="press-feedback inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                <Play className="h-4 w-4" aria-hidden />
                Đọc
              </a>
              <Button
                variant="outline"
                className="h-10 gap-2 rounded-full px-4 text-destructive hover:text-destructive"
                onClick={() => setConfirmDeleteManga(true)}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Xóa truyện</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Danh sách chương — CRUD đầy đủ */}
      <section aria-label="Quản lý chương">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold tracking-tight">
            Chương{" "}
            <span className="text-sm font-normal text-muted-foreground">
              ({(chaptersData?.total ?? 0).toLocaleString("vi-VN")})
            </span>
          </h2>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-full px-3"
              onClick={() => setChapterSort((s) => (s === "asc" ? "desc" : "asc"))}
              aria-label={chapterSort === "asc" ? "Đang xếp tăng dần" : "Đang xếp giảm dần"}
            >
              {chapterSort === "asc" ? <ChevronUp className="h-3.5 w-3.5" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
              {chapterSort === "asc" ? "Tăng dần" : "Giảm dần"}
            </Button>
            <Button size="sm" className="h-8 gap-1.5 rounded-full px-3" onClick={() => setChapterFormOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Thêm chương
            </Button>
          </div>
        </div>

        {chaptersLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-xl" />
            ))}
          </div>
        ) : chaptersData && chaptersData.items.length > 0 ? (
          <>
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {chaptersData.items.map((c) => (
                <li key={c.id} className="group flex items-center gap-2 px-3 py-3 transition-colors hover:bg-accent/40 sm:gap-3 sm:px-4">
                  <button
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() => c.pageCount > 0 && navigate(`/reader/${manga.id}/${c.id}`)}
                    disabled={c.pageCount === 0}
                  >
                    <span className="w-12 shrink-0 text-left font-mono text-sm font-bold tabular-nums text-primary sm:w-14">
                      {c.chapterNumber}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{c.title ?? `Chương ${c.chapterNumber}`}</p>
                      <p className="text-xs text-muted-foreground">
                        {c.pageCount > 0 ? (
                          <>
                            <span className="tabular-nums">{c.pageCount}</span> trang · {formatBytes(c.sizeBytes)} · {formatDate(c.createdAt)}
                          </>
                        ) : (
                          <span className="text-amber-500">Chưa có trang — cần upload ảnh</span>
                        )}
                      </p>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-muted-foreground hover:text-primary"
                      onClick={() => setPagesDialogChapter(c.id)}
                      aria-label="Quản lý trang"
                      title="Quản lý trang"
                    >
                      <Layers className="h-4 w-4" aria-hidden />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground"
                          aria-label="Thao tác"
                        >
                          <MoreVertical className="h-4 w-4" aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => navigate(`/admin/upload?manga=${manga.id}&chapter=${c.id}`)}>
                          <Upload className="h-4 w-4" aria-hidden />
                          Upload thêm / thay trang
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => {
                            setEditingChapter(c);
                            setChapterFormOpen(true);
                          }}
                        >
                          <Pencil className="h-4 w-4" aria-hidden />
                          Sửa chương
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onClick={() => setDeletingChapter(c)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                          Xóa chương
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </li>
              ))}
            </ul>

            {chaptersData.totalPages > 1 && (
              <Pagination page={chapterPage} totalPages={chaptersData.totalPages} onChange={setChapterPage} />
            )}
          </>
        ) : (
          <EmptyState
            mascot="book"
            title="Chưa có chương nào"
            description="Dùng tính năng nhập từ thư mục để thêm toàn bộ chương cùng lúc."
            action={
              <Button className="gap-2 rounded-full" onClick={() => setChapterFormOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden />
                Thêm chương đầu tiên
              </Button>
            }
          />
        )}
      </section>

      {/* Dialogs */}
      <MangaFormDialog open={editOpen} onOpenChange={setEditOpen} editing={manga} />
      <ChapterFormDialog
        open={chapterFormOpen}
        onOpenChange={setChapterFormOpen}
        mangaId={mangaId}
        editing={editingChapter}
      />
      <ChapterPagesDialog
        open={pagesDialogChapter !== null}
        onOpenChange={(open) => !open && setPagesDialogChapter(null)}
        mangaId={mangaId}
        chapterId={pagesDialogChapter}
      />

      <ConfirmDialog
        open={confirmDeleteManga}
        onOpenChange={setConfirmDeleteManga}
        title={`Xóa truyện "${manga.title}"?`}
        description={`Toàn bộ ${manga.chapterCount} chương, ${manga.pageCount.toLocaleString("vi-VN")} trang và ${formatBytes(manga.sizeBytes)} ảnh trên Cloudflare R2 sẽ bị xóa vĩnh viễn. Không thể hoàn tác.`}
        confirmLabel="Xóa vĩnh viễn"
        destructive
        onConfirm={async () => {
          try {
            await deleteManga.mutateAsync(manga.id);
            toast.success("Đã xóa truyện và toàn bộ dữ liệu liên quan.");
            navigate("/admin/mangas");
          } catch (err) {
            toastMutationError(err, "Xóa truyện thất bại.");
          }
        }}
      />

      <ConfirmDialog
        open={deletingChapter !== null}
        onOpenChange={(open) => !open && setDeletingChapter(null)}
        title={`Xóa chương ${deletingChapter?.chapterNumber}?`}
        description={`${deletingChapter?.pageCount ?? 0} trang ảnh trên R2 sẽ bị xóa vĩnh viễn cùng dữ liệu chương.`}
        confirmLabel="Xóa chương"
        destructive
        onConfirm={async () => {
          if (!deletingChapter) return;
          try {
            await deleteChapter.mutateAsync({ id: deletingChapter.id, mangaId });
            toast.success("Đã xóa chương.");
          } catch (err) {
            toastMutationError(err, "Xóa chương thất bại.");
          } finally {
            setDeletingChapter(null);
          }
        }}
      />
    </div>
  );
}
