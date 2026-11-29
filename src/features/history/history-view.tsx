"use client";

import { useEffect, useMemo, useState } from "react";
import { BookOpen, Play, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Pagination } from "@/components/common/pagination";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { CoverImage } from "@/components/manga/cover-image";
import { useHistory, useDeleteHistory, toastMutationError } from "@/hooks/queries";
import { navigate, queryInt, updateRouteQuery, useHashRoute } from "@/lib/client/hash-router";
import { formatRelativeTime } from "@/utils/format";
import type { HistoryEntryDto } from "@/types";
import { toast } from "sonner";

/** Nhóm lịch sử theo mốc thời gian (Hôm nay / Hôm qua / Tuần này / Trước đó). */
function timeGroup(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = date.getTime();
  if (t >= startOfToday) return "Hôm nay";
  if (t >= startOfToday - 86_400_000) return "Hôm qua";
  if (t >= startOfToday - 7 * 86_400_000) return "Tuần này";
  if (t >= startOfToday - 30 * 86_400_000) return "Tháng này";
  return "Trước đó";
}

const GROUP_ORDER = ["Hôm nay", "Hôm qua", "Tuần này", "Tháng này", "Trước đó"];

export function HistoryView() {
  const route = useHashRoute();
  const page = queryInt(route.query, "page", 1);
  const { data, isLoading, isError, error, refetch } = useHistory(page);
  const deleteHistory = useDeleteHistory();
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmManga, setConfirmManga] = useState<string | null>(null);

  const setPage = (p: number) =>
    navigate(`/history${updateRouteQuery(route.query, { page: String(p) })}`, { replace: true });

  // Kẹp trang khi tổng số trang giảm (xóa mục cuối của trang cuối) — tránh
  // rơi vào trang trống hiển thị nhầm empty state "Chưa có lịch sử đọc"
  const totalPages = data?.totalPages ?? 1;
  useEffect(() => {
    if (page > totalPages) setPage(Math.max(1, totalPages));
  }, [totalPages, page]);

  // Nhóm item theo mốc thời gian (giữ thứ tự mới nhất trước)
  const groups = useMemo(() => {
    const map = new Map<string, HistoryEntryDto[]>();
    for (const item of data?.items ?? []) {
      const key = timeGroup(item.readAt);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({ label: g, items: map.get(g)! }));
  }, [data]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Lịch sử đọc</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {data ? `${data.total.toLocaleString("vi-VN")} chương đã đọc` : "Đang tải…"}
          </p>
        </div>
        {data && data.items.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-full border-destructive/40 px-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setConfirmClearAll(true)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Xóa tất cả
          </Button>
        )}
      </div>

      {isError ? (
        <ErrorState
          message={(error as Error)?.message ?? "Không tải được lịch sử."}
          onRetry={() => void refetch()}
        />
      ) : isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      ) : data && data.items.length === 0 ? (
        <EmptyState
          mascot="sleeping"
          title="Chưa có lịch sử đọc"
          description="Mở bất kỳ chương nào để bắt đầu — vị trí đọc sẽ được tự động lưu."
          action={
            <Button className="gap-2 rounded-full" onClick={() => navigate("/library")}>
              <BookOpen className="h-4 w-4" aria-hidden />
              Đến thư viện
            </Button>
          }
        />
      ) : data ? (
        <>
          {groups.map((group) => (
            <section key={group.label} aria-label={`Lịch sử ${group.label.toLowerCase()}`}>
              <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {group.label}
              </h2>
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {group.items.map((h) => (
                  <li key={h.id} className="group flex items-center gap-3 p-3 sm:gap-4">
                    <a
                      href={`#/manga/${h.mangaId}`}
                      className="h-[72px] w-12 shrink-0 overflow-hidden rounded-lg border bg-muted"
                      aria-label={`Xem ${h.mangaTitle}`}
                    >
                      <CoverImage src={h.coverUrl} alt={`Bìa ${h.mangaTitle}`} />
                    </a>
                    <div className="min-w-0 flex-1">
                      <a
                        href={`#/manga/${h.mangaId}`}
                        className="block max-w-full truncate text-left text-sm font-semibold hover:text-primary"
                      >
                        {h.mangaTitle}
                      </a>
                      <p className="truncate text-xs text-muted-foreground">
                        Chương {h.chapterNumber}
                        {h.chapterTitle ? ` — ${h.chapterTitle}` : ""}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Đến trang <span className="tabular-nums">{h.pageNumber}</span>/
                        <span className="tabular-nums">{h.pageCount}</span> ·{" "}
                        {formatRelativeTime(h.readAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        className="h-8 gap-1.5 rounded-full px-3"
                        onClick={() =>
                          navigate(`/reader/${h.mangaId}/${h.chapterId}?page=${h.pageNumber}`)
                        }
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden />
                        <span className="hidden sm:inline">Đọc tiếp</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        onClick={() => setConfirmManga(h.mangaId)}
                        aria-label="Xóa lịch sử truyện này"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {data.totalPages > 1 && (
            <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
          )}
        </>
      ) : null}

      <ConfirmDialog
        open={confirmClearAll}
        onOpenChange={setConfirmClearAll}
        title="Xóa toàn bộ lịch sử đọc?"
        description="Tiến độ đọc hiện tại của các truyện (tiếp tục đọc) sẽ được giữ lại, chỉ xóa danh sách lịch sử."
        confirmLabel="Xóa tất cả"
        destructive
        onConfirm={async () => {
          try {
            await deleteHistory.mutateAsync(null);
            toast.success("Đã xóa toàn bộ lịch sử đọc.");
          } catch (err) {
            toastMutationError(err, "Xóa lịch sử thất bại.");
          }
        }}
      />

      <ConfirmDialog
        open={confirmManga !== null}
        onOpenChange={(open) => !open && setConfirmManga(null)}
        title="Xóa lịch sử của truyện này?"
        description="Các chương đã đọc của truyện này sẽ bị xóa khỏi lịch sử."
        confirmLabel="Xóa"
        destructive
        onConfirm={async () => {
          if (!confirmManga) return;
          try {
            await deleteHistory.mutateAsync(confirmManga);
            toast.success("Đã xóa lịch sử của truyện.");
          } catch (err) {
            toastMutationError(err, "Xóa lịch sử thất bại.");
          } finally {
            setConfirmManga(null);
          }
        }}
      />
    </div>
  );
}
