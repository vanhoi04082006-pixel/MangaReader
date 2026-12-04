"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  LayoutGrid,
  List,
  Search,
  SlidersHorizontal,
  Tags,
  X,
} from "lucide-react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Pagination } from "@/components/common/pagination";
import { FilterChip } from "@/components/common/filter-chip";
import { MangaGrid, MangaListItem } from "@/components/manga/manga-card";
import { useMangas, useGenres, type MangaFilters } from "@/hooks/queries";
import { navigate, updateRouteQuery, useHashRoute, queryInt } from "@/lib/client/hash-router";
import { MangaGridSkeleton } from "@/components/manga/manga-grid-skeleton";
import type { MangaStatus } from "@/schemas";
import { cn } from "@/lib/utils";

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

function statusLabel(value: string): string {
  return STATUS_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

/**
 * Thư viện — màn hình đẹp và dễ dùng nhất của Reader App.
 * Giữ nguyên toàn bộ hành vi lọc/tìm/sắp xếp theo URL (deep-link được).
 */
export function LibraryView({ favoritesOnly = false }: { favoritesOnly?: boolean }) {
  const route = useHashRoute();
  const [view, setView] = useState<"grid" | "list">("grid");
  const [tab, setTab] = useState<"manga" | "genres">("manga");
  const [genreFilterOpen, setGenreFilterOpen] = useState(false);

  const routeSearch = route.query.get("search") ?? "";
  const [searchInput, setSearchInput] = useState(routeSearch);
  const [prevRouteSearch, setPrevRouteSearch] = useState(routeSearch);

  // Đồng bộ input khi query đổi (back/forward) — derived state pattern
  if (prevRouteSearch !== routeSearch) {
    setPrevRouteSearch(routeSearch);
    setSearchInput(routeSearch);
  }

  // Thể loại đã chọn: hỗ trợ `genres` (nhiều) + `genre` (legacy deeplink)
  const genresParam = route.query.get("genres") ?? "";
  const legacyGenreParam = route.query.get("genre");
  const selectedGenres = useMemo(() => {
    const list = genresParam.split(",").map((s) => s.trim()).filter(Boolean);
    if (legacyGenreParam && !list.includes(legacyGenreParam)) list.push(legacyGenreParam);
    return list;
  }, [genresParam, legacyGenreParam]);

  const status = (route.query.get("status") ?? "") as MangaStatus | "";
  const sort = (route.query.get("sort") ?? "createdAt") as MangaFilters["sort"];
  const order = (route.query.get("order") ?? "desc") as "asc" | "desc";
  const page = queryInt(route.query, "page", 1);

  const setQuery = (patch: Record<string, string | null>) => {
    const base = favoritesOnly ? "/favorites" : "/library";
    navigate(`${base}${updateRouteQuery(route.query, patch)}`, { replace: true });
  };

  const setGenres = (next: string[]) => {
    setQuery({ genres: next.length ? next.join(",") : null, genre: null, page: null });
  };

  const filters: MangaFilters = {
    search: routeSearch || undefined,
    genres: selectedGenres.length ? selectedGenres : undefined,
    status: status || undefined,
    sort,
    order,
    favorites: favoritesOnly,
    page,
    pageSize: 21,
  };

  const { data, isLoading, isError, error, refetch } = useMangas(filters);
  const { data: genresData } = useGenres();
  const activeFilterCount = (routeSearch ? 1 : 0) + selectedGenres.length + (status ? 1 : 0);

  const onSearchSubmit = (value: string) => {
    setQuery({ search: value.trim() || null, page: null });
  };

  // Trở về trang hợp lệ khi danh sách rút ngắn sau khi lọc
  useEffect(() => {
    if (!data) return;
    if (data.items.length === 0 && data.totalPages > 0 && page > data.totalPages) {
      setQuery({ page: String(data.totalPages) });
    }
  }, [data, page]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">
          {favoritesOnly ? "Yêu thích" : "Thư viện"}
        </h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {data ? `${data.total.toLocaleString("vi-VN")} truyện` : "Đang tải…"}
        </p>
      </div>

      {/* Toolbar: tìm kiếm + lọc + sắp xếp + đổi dạng xem */}
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="relative min-w-0 flex-1 sm:max-w-xs"
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit(searchInput);
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Tìm theo tên, tác giả…"
            className="h-9 rounded-full border-transparent bg-muted/70 pl-9 pr-8 focus-visible:bg-background"
            aria-label="Tìm truyện"
          />
          {searchInput ? (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                onSearchSubmit("");
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
              aria-label="Xóa tìm kiếm"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </form>

        <Popover open={genreFilterOpen} onOpenChange={setGenreFilterOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={cn(
                "h-9 gap-2 rounded-full",
                selectedGenres.length > 0 && "border-primary/50 text-primary"
              )}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
              <span className="max-w-20 truncate sm:max-w-none">
                {selectedGenres.length === 1
                  ? selectedGenres[0]
                  : selectedGenres.length > 1
                    ? `${selectedGenres[0]} +${selectedGenres.length - 1}`
                    : "Thể loại"}
              </span>
              {activeFilterCount > 0 && selectedGenres.length === 0 && (
                <span className="rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground">
                  {activeFilterCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-0">
            <div className="scrollbar-thin max-h-80 overflow-y-auto p-2">
              <button
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent",
                  selectedGenres.length === 0 && "font-medium text-primary"
                )}
                onClick={() => setGenres([])}
              >
                Tất cả thể loại
              </button>
              {(genresData?.genres ?? []).map((g) => {
                const active = selectedGenres.includes(g.name);
                return (
                  <button
                    key={g.id}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent",
                      active && "font-medium text-primary"
                    )}
                    onClick={() =>
                      setGenres(
                        active
                          ? selectedGenres.filter((x) => x !== g.name)
                          : [...selectedGenres, g.name]
                      )
                    }
                  >
                    {/* KHÔNG dùng <Checkbox/> lồng trong <button> (hydration error) — indicator thuần */}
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
          value={status || "all"}
          onValueChange={(v) => setQuery({ status: v === "all" ? null : v, page: null })}
        >
          <SelectTrigger className="h-9 w-[128px] rounded-full sm:w-[150px]" aria-label="Lọc trạng thái">
            <SelectValue placeholder="Trạng thái" />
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
            setQuery({ sort: s, order: o, page: null });
          }}
        >
          <SelectTrigger className="h-9 w-[140px] rounded-full sm:w-[190px]" aria-label="Sắp xếp">
            <SelectValue placeholder="Sắp xếp" />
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

        <div className="ml-auto flex overflow-hidden rounded-full border">
          <button
            className={cn(
              "flex h-9 w-9 items-center justify-center transition-colors",
              view === "grid" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
            onClick={() => setView("grid")}
            aria-label="Xem dạng lưới"
            aria-pressed={view === "grid"}
          >
            <LayoutGrid className="h-4 w-4" aria-hidden />
          </button>
          <button
            className={cn(
              "flex h-9 w-9 items-center justify-center transition-colors",
              view === "list" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
            onClick={() => setView("list")}
            aria-label="Xem dạng danh sách"
            aria-pressed={view === "list"}
          >
            <List className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>

      {/* Tab: Truyện / Thể loại */}
      <Tabs value={tab} onValueChange={(v) => setTab(v as "manga" | "genres")}>
        <TabsList>
          <TabsTrigger value="manga" className="gap-1.5">
            <LayoutGrid className="h-4 w-4" aria-hidden />
            Truyện
          </TabsTrigger>
          <TabsTrigger value="genres" className="gap-1.5">
            <Tags className="h-4 w-4" aria-hidden />
            Thể loại{selectedGenres.length > 0 ? ` (${selectedGenres.length})` : ""}
          </TabsTrigger>
        </TabsList>

        {/* Tab TRUYỆN */}
        <TabsContent value="manga" className="mt-4 space-y-4">
          {activeFilterCount > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Bộ lọc đang áp dụng">
              {routeSearch ? (
                <FilterChip
                  label={`Từ khóa: "${routeSearch}"`}
                  onRemove={() => setQuery({ search: null, page: null })}
                />
              ) : null}
              {selectedGenres.map((g) => (
                <FilterChip
                  key={g}
                  label={`Thể loại: ${g}`}
                  onRemove={() => setGenres(selectedGenres.filter((x) => x !== g))}
                />
              ))}
              {status ? (
                <FilterChip
                  label={`Trạng thái: ${statusLabel(status)}`}
                  onRemove={() => setQuery({ status: null, page: null })}
                />
              ) : null}
              {activeFilterCount > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => navigate(favoritesOnly ? "/favorites" : "/library")}
                >
                  <X className="h-3 w-3" aria-hidden />
                  Xóa tất cả lọc
                </Button>
              )}
            </div>
          )}

          {isError ? (
            <ErrorState
              message={(error as Error)?.message ?? "Không tải được thư viện."}
              onRetry={() => void refetch()}
            />
          ) : isLoading ? (
            view === "grid" ? (
              <MangaGridSkeleton />
            ) : (
              <div className="space-y-3">
                {Array.from({ length: 8 }).map((_, i) => (
                  <Skeleton key={i} className="h-24 rounded-xl" />
                ))}
              </div>
            )
          ) : data && data.items.length === 0 ? (
            <EmptyState
              mascot={activeFilterCount > 0 ? "curious" : favoritesOnly ? "starstruck" : "sitting"}
              title={
                activeFilterCount > 0
                  ? "Không có truyện khớp bộ lọc"
                  : favoritesOnly
                    ? "Chưa có truyện yêu thích"
                    : "Thư viện đang trống"
              }
              description={
                activeFilterCount > 0
                  ? "Thử bỏ bớt điều kiện lọc hoặc tìm với từ khóa khác."
                  : favoritesOnly
                    ? "Nhấn vào trái tim ở trang chi tiết truyện để thêm vào yêu thích."
                    : "Thêm truyện từ khu vực quản trị — nhập hàng loạt chỉ bằng một thư mục."
              }
              action={
                activeFilterCount > 0 ? (
                  <Button variant="outline" onClick={() => navigate(favoritesOnly ? "/favorites" : "/library")}>
                    Xóa bộ lọc
                  </Button>
                ) : undefined
              }
            />
          ) : data ? (
            <>
              {view === "grid" ? (
                <MangaGrid mangas={data.items} />
              ) : (
                <div className="space-y-3">
                  {data.items.map((m) => (
                    <MangaListItem key={m.id} manga={m} />
                  ))}
                </div>
              )}

              {data.totalPages > 1 && (
                <Pagination
                  page={page}
                  totalPages={data.totalPages}
                  onChange={(p) => setQuery({ page: String(p) })}
                />
              )}
            </>
          ) : null}
        </TabsContent>

        {/* Tab THỂ LOẠI — chọn nhiều thể loại rồi áp dụng */}
        <TabsContent value="genres" className="mt-4">
          <GenrePicker
            genres={genresData?.genres ?? []}
            selected={selectedGenres}
            onApply={(next) => {
              setGenres(next);
              setTab("manga");
            }}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** Tab thể loại: tìm kiếm + chip chọn nhiều + áp dụng bộ lọc. */
function GenrePicker({
  genres,
  selected,
  onApply,
}: {
  genres: Array<{ id: string; name: string; mangaCount: number }>;
  selected: string[];
  onApply: (next: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<string[]>(selected);
  useEffect(() => {
    setDraft(selected);
  }, [selected.join(",")]);

  const q = query.trim().toLowerCase();
  const filtered = q ? genres.filter((g) => g.name.toLowerCase().includes(q)) : genres;

  const toggle = (name: string) => {
    setDraft((d) => (d.includes(name) ? d.filter((x) => x !== name) : [...d, name]));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm thể loại…"
            className="h-9 rounded-full border-transparent bg-muted/70 pl-9 pr-8 focus-visible:bg-background"
            aria-label="Tìm thể loại"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
              aria-label="Xóa"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
        <span className="text-sm text-muted-foreground">
          Đã chọn <span className="font-semibold text-foreground">{draft.length}</span> thể loại
        </span>
        <div className="ml-auto flex gap-2">
          {draft.length > 0 && (
            <Button variant="outline" size="sm" className="h-9 rounded-full" onClick={() => setDraft([])}>
              Bỏ chọn
            </Button>
          )}
          <Button size="sm" className="h-9 rounded-full" onClick={() => onApply(draft)}>
            Lọc truyện
          </Button>
        </div>
      </div>

      <div className="scrollbar-thin max-h-[26rem] overflow-y-auto rounded-xl border bg-card p-3">
        <div className="flex flex-wrap gap-1.5">
          {filtered.map((g) => {
            const active = draft.includes(g.name);
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => toggle(g.name)}
                className={cn(
                  "press-feedback inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm transition-colors",
                  active
                    ? "border-primary bg-primary/15 font-medium text-primary"
                    : "bg-background text-foreground/80 hover:border-primary/40 hover:text-foreground"
                )}
                aria-pressed={active}
              >
                {active && <Check className="h-3.5 w-3.5" aria-hidden />}
                {g.name}
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{g.mangaCount}</span>
              </button>
            );
          })}
        </div>
        {filtered.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Không có thể loại nào khớp "{query}".
          </p>
        )}
      </div>
    </div>
  );
}
