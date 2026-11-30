"use client";

import { useEffect, useState } from "react";
import { Check, ChevronRight, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Pagination } from "@/components/common/pagination";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { FilterChip } from "@/components/common/filter-chip";
import { MangaFormDialog } from "@/features/manga/manga-form-dialog";
import { CoverImage } from "@/components/manga/cover-image";
import { STATUS_LABELS } from "@/components/manga/manga-card";
import { useMangas, useGenres, useDeleteManga, toastMutationError } from "@/hooks/queries";
import type { MangaFilters, } from "@/hooks/queries";
import type { MangaSummaryDto } from "@/types";
import type { MangaStatus } from "@/schemas";
import { formatNumber } from "@/utils/format";
import { navigate } from "@/lib/client/hash-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// =============================================================
// Quản lý truyện — bảng desktop / thẻ mobile, đầy đủ CRUD.
// Thêm mới: MangaFormDialog; Sửa/Xóa: vào trang quản lý từng truyện.
// =============================================================

const SORT_OPTIONS = [
  { value: "createdAt", label: "Ngày thêm" },
  { value: "updatedAt", label: "Ngày cập nhật" },
  { value: "title", label: "Tên truyện" },
  { value: "lastRead", label: "Lần đọc gần nhất" },
];

const STATUS_OPTIONS: Array<{ value: MangaStatus | "all"; label: string }> = [
  { value: "all", label: "Mọi trạng thái" },
  { value: "ONGOING", label: "Đang ra" },
  { value: "COMPLETED", label: "Hoàn thành" },
  { value: "HIATUS", label: "Tạm dừng" },
  { value: "DROPPED", label: "Ngừng làm" },
];

const PAGE_SIZE = 20;

export function AdminMangasView() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<MangaStatus | "all">("all");
  const [genres, setGenres] = useState<string[]>([]);
  const [sort, setSort] = useState<NonNullable<MangaFilters["sort"]>>("updatedAt");
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [genreFilterOpen, setGenreFilterOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleting, setDeleting] = useState<MangaSummaryDto | null>(null);

  const filters: MangaFilters = {
    search: search.trim() || undefined,
    genres: genres.length ? genres : undefined,
    status: status === "all" ? undefined : status,
    sort,
    order,
    page,
    pageSize: PAGE_SIZE,
  };

  const { data, isLoading, isError, error, refetch } = useMangas(filters);
  const { data: genresData } = useGenres();
  const deleteManga = useDeleteManga();

  // Kẹp trang khi tổng số trang giảm (VD: xóa truyện cuối của trang cuối) —
  // tránh trang trống hiển thị nhầm empty state trong khi vẫn còn dữ liệu
  const totalPages = data?.totalPages ?? 1;
  useEffect(() => {
    if (page > totalPages) setPage(Math.max(1, totalPages));
  }, [totalPages, page]);

  const activeFilterCount =
    (search.trim() ? 1 : 0) + genres.length + (status !== "all" ? 1 : 0);

  const resetFilters = () => {
    setSearch("");
    setStatus("all");
    setGenres([]);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Quản lý truyện</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {data ? `${data.total.toLocaleString("vi-VN")} truyện` : "Đang tải…"}
          </p>
        </div>
        <Button className="h-9 gap-2 rounded-full" onClick={() => setCreateOpen(true)}>
          Thêm truyện
        </Button>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm theo tên, tác giả…"
            className="h-9 rounded-full border-transparent bg-muted/70 pl-9 focus-visible:bg-background"
            aria-label="Tìm truyện"
          />
        </div>

        <Popover open={genreFilterOpen} onOpenChange={setGenreFilterOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={cn("h-9 gap-2 rounded-full", genres.length > 0 && "border-primary/50 text-primary")}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
              <span className="max-w-20 truncate">
                {genres.length === 1
                  ? genres[0]
                  : genres.length > 1
                    ? `${genres.length} thể loại`
                    : "Thể loại"}
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-0">
            <div className="scrollbar-thin max-h-80 overflow-y-auto p-2">
              {(genresData?.genres ?? []).map((g) => {
                const active = genres.includes(g.name);
                return (
                  <button
                    key={g.id}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent",
                      active && "font-medium text-primary"
                    )}
                    onClick={() => {
                      setGenres(active ? genres.filter((x) => x !== g.name) : [...genres, g.name]);
                      setPage(1);
                    }}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/40"
                      )}
                    >
                      {active && <Check className="h-3 w-3" />}
                    </span>
                    <span className="flex-1 truncate text-left">{g.name}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{g.mangaCount}</span>
                  </button>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>

        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v as MangaStatus | "all");
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-[128px] rounded-full sm:w-[150px]" aria-label="Lọc trạng thái">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={`${sort}:${order}`}
          onValueChange={(v) => {
            const [s, o] = v.split(":");
            setSort(s as NonNullable<MangaFilters["sort"]>);
            setOrder(o as "asc" | "desc");
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-[140px] rounded-full sm:w-[190px]" aria-label="Sắp xếp">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORT_OPTIONS.map((opt) => (
              <SelectItem key={`${opt.value}:desc`} value={`${opt.value}:desc`}>
                {opt.label} ↓
              </SelectItem>
            ))}
            {SORT_OPTIONS.map((opt) => (
              <SelectItem key={`${opt.value}:asc`} value={`${opt.value}:asc`}>
                {opt.label} ↑
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Bộ lọc đang áp dụng */}
      {activeFilterCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Bộ lọc đang áp dụng">
          {search.trim() ? (
            <FilterChip
              label={`Từ khóa: "${search.trim()}"`}
              onRemove={() => {
                setSearch("");
                setPage(1);
              }}
            />
          ) : null}
          {genres.map((g) => (
            <FilterChip
              key={g}
              label={`Thể loại: ${g}`}
              onRemove={() => {
                setGenres(genres.filter((x) => x !== g));
                setPage(1);
              }}
            />
          ))}
          {status !== "all" ? (
            <FilterChip
              label={`Trạng thái: ${STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status}`}
              onRemove={() => {
                setStatus("all");
                setPage(1);
              }}
            />
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={resetFilters}
          >
            Xóa tất cả lọc
          </Button>
        </div>
      )}

      {/* Danh sách */}
      {isError ? (
        <ErrorState
          message={(error as Error)?.message ?? "Không tải được danh sách."}
          onRetry={() => void refetch()}
        />
      ) : isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      ) : data && data.items.length === 0 ? (
        <EmptyState
          mascot="curious"
          title="Không có truyện nào"
          description={
            activeFilterCount > 0
              ? "Thử bỏ bớt điều kiện lọc."
              : "Bắt đầu bằng cách thêm truyện mới."
          }
          action={
            <Button className="gap-2 rounded-full" onClick={() => setCreateOpen(true)}>
              Thêm truyện
            </Button>
          }
        />
      ) : data ? (
        <>
          {/* Mobile: card list / Desktop: bảng */}
          <ul className="divide-y overflow-hidden rounded-xl border bg-card md:hidden">
            {data.items.map((m) => (
              <li key={m.id} className="flex items-center gap-3 p-3">
                <div className="h-16 w-11 shrink-0 overflow-hidden rounded-md border bg-muted">
                  <CoverImage src={m.coverUrl} alt={`Bìa ${m.title}`} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{m.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {m.author ?? "—"} · {STATUS_LABELS[m.status]}
                  </p>
                  <p className="text-[11px] tabular-nums text-muted-foreground">
                    {formatNumber(m.chapterCount)} chương · {formatNumber(m.pageCount)} trang
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    onClick={() => setDeleting(m)}
                    aria-label={`Xóa ${m.title}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => navigate(`/admin/mangas/${m.id}`)}
                    aria-label={`Quản lý ${m.title}`}
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Truyện</th>
                  <th className="px-3 py-3 font-medium">Trạng thái</th>
                  <th className="px-3 py-3 text-right font-medium">Chương</th>
                  <th className="px-3 py-3 text-right font-medium">Trang</th>
                  <th className="px-3 py-3 font-medium">Cập nhật</th>
                  <th className="px-4 py-3" aria-label="Thao tác" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.items.map((m) => (
                  <tr
                    key={m.id}
                    className="cursor-pointer transition-colors hover:bg-accent/30 focus-visible:bg-accent/30 focus-visible:outline-none"
                    tabIndex={0}
                    onClick={() => navigate(`/admin/mangas/${m.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") navigate(`/admin/mangas/${m.id}`);
                    }}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="h-12 w-8 shrink-0 overflow-hidden rounded border bg-muted">
                          <CoverImage src={m.coverUrl} alt="" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-medium">{m.title}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {m.author ?? "—"}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className="text-xs">{STATUS_LABELS[m.status]}</span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {formatNumber(m.chapterCount)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {formatNumber(m.pageCount)}
                    </td>
                    <td className="px-3 py-3 text-xs text-muted-foreground">
                      {new Date(m.updatedAt).toLocaleDateString("vi-VN")}
                    </td>
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleting(m)}
                          aria-label={`Xóa ${m.title}`}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => navigate(`/admin/mangas/${m.id}`)}
                          aria-label={`Quản lý ${m.title}`}
                        >
                          <ChevronRight className="h-4 w-4" aria-hidden />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.totalPages > 1 && (
            <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
          )}
        </>
      ) : null}

      {/* Dialogs */}
      <MangaFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        goToUploadAfterCreate
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Xóa truyện "${deleting?.title ?? ""}"?`}
        description={`Toàn bộ ${deleting?.chapterCount ?? 0} chương và ${(deleting?.pageCount ?? 0).toLocaleString("vi-VN")} trang ảnh trên Cloudflare R2 sẽ bị xóa vĩnh viễn. Không thể hoàn tác.`}
        confirmLabel="Xóa vĩnh viễn"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await deleteManga.mutateAsync(deleting.id);
            toast.success("Đã xóa truyện và toàn bộ dữ liệu liên quan.");
          } catch (err) {
            toastMutationError(err, "Xóa truyện thất bại.");
          } finally {
            setDeleting(null);
          }
        }}
      />
    </div>
  );
}
