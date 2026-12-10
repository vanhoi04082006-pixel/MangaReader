"use client";

// Cinema Library — poster grid, tim kiem, loc the loai/trang thai, sap xep, phan trang.

import { useMemo, useState } from "react";
import { Clapperboard, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useHashRoute } from "@/lib/client/hash-router";
import { useVideoGenres, useVideoSeriesList } from "@/hooks/queries";
import { PosterCard } from "@/features/cinema/cinema-shared";
import { cn } from "@/lib/utils";

const SORTS = [
  { value: "updatedAt", label: "Mới cập nhật" },
  { value: "createdAt", label: "Mới thêm" },
  { value: "title", label: "Tên A–Z" },
  { value: "year", label: "Năm phát hành" },
];

export function CinemaLibrary() {
  const route = useHashRoute();
  const initialSearch = route.query.get("search") ?? "";
  const initialGenre = route.query.get("genre") ?? "";
  const [search, setSearch] = useState(initialSearch);
  const [genre, setGenre] = useState(initialGenre);
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("updatedAt");
  const [page, setPage] = useState(1);

  const genres = useVideoGenres();
  const list = useVideoSeriesList({
    search: search.trim() || undefined,
    genre: genre || undefined,
    status: status !== "all" ? status : undefined,
    sort,
    page,
    pageSize: 24,
  });

  const totalPages = list.data?.totalPages ?? 1;
  const items = useMemo(() => list.data?.items ?? [], [list.data]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Phim bộ</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {list.data ? `${list.data.total} bộ phim` : "Đang tải…"}
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-44 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Tìm tên phim…"
              aria-label="Tìm kiếm phim"
              className="h-10 w-full rounded-md border border-input bg-card pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus:border-primary/60"
            />
          </div>
          <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
            <SelectTrigger className="w-40" aria-label="Lọc trạng thái">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Mọi trạng thái</SelectItem>
              <SelectItem value="ONGOING">Đang ra</SelectItem>
              <SelectItem value="COMPLETED">Hoàn thành</SelectItem>
              <SelectItem value="HIATUS">Tạm dừng</SelectItem>
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => { setSort(v); setPage(1); }}>
            <SelectTrigger className="w-44" aria-label="Sắp xếp">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc thể loại">
          <button
            type="button"
            onClick={() => { setGenre(""); setPage(1); }}
            aria-pressed={!genre}
            className={cn(
              "press-feedback rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
              !genre ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"
            )}
          >
            Tất cả
          </button>
          {(genres.data?.items ?? []).map((g) => {
            const active = genre === g.name;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => { setGenre(active ? "" : g.name); setPage(1); }}
                aria-pressed={active}
                className={cn(
                  "press-feedback inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"
                )}
              >
                {g.name}
                {(g.seriesCount ?? 0) > 0 ? (
                  <span className={cn(
                    "rounded-full px-1.5 text-[10px] font-semibold tabular-nums",
                    active ? "bg-white/25 text-primary-foreground" : "bg-muted text-muted-foreground"
                  )}>
                    {g.seriesCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {list.isError ? (
        <ErrorState message="Không tải được danh sách phim." onRetry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="aspect-[2/3] w-full rounded-lg" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Clapperboard}
          title="Không tìm thấy phim"
          description="Thử đổi từ khóa tìm kiếm hoặc bộ lọc thể loại/trạng thái."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-6">
            {items.map((s) => (
              <PosterCard key={s.id} series={s} />
            ))}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2 text-sm">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Trước
              </Button>
              <span className="text-muted-foreground">
                Trang {page}/{totalPages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Tiếp
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
