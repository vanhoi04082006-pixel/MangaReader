"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Search, Tag, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useGenres, toastMutationError } from "@/hooks/queries";
import { api, ApiClientError } from "@/lib/client/api";
import { formatNumber } from "@/utils/format";
import { toast } from "sonner";
import type { GenreDto } from "@/types";

// =============================================================
// Quản lý thể loại — tách khỏi Settings cũ.
// Xóa thể loại KHÔNG đang dùng (API chặn 409 khi đang được dùng).
// =============================================================

export function AdminGenresView() {
  const { data, isLoading } = useGenres();
  const genres = data?.genres ?? [];
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("");
  const [pendingDelete, setPendingDelete] = useState<GenreDto | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return genres;
    return genres.filter((g) => g.name.toLowerCase().includes(q));
  }, [genres, filter]);

  const unusedCount = useMemo(() => genres.filter((g) => g.mangaCount === 0).length, [genres]);

  const doDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.del(`/api/genres/${pendingDelete.id}`);
      toast.success(`Đã xóa thể loại "${pendingDelete.name}".`);
      setPendingDelete(null);
      await queryClient.invalidateQueries({ queryKey: ["genres"] });
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "genre_in_use") {
        toast.error(err.message);
        await queryClient.invalidateQueries({ queryKey: ["genres"] });
      } else {
        toastMutationError(err, "Xóa thể loại thất bại.");
      }
      throw err;
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Thể loại</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {formatNumber(genres.length)} thể loại · {formatNumber(unusedCount)} chưa được dùng (xóa được)
        </p>
      </div>

      <div className="rounded-2xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Tìm thể loại…"
              className="h-9 rounded-full border-transparent bg-muted/70 pl-9 focus-visible:bg-background"
              aria-label="Tìm thể loại"
            />
          </div>
          <img
            src="/mascots/tag.png"
            alt=""
            aria-hidden
            className="hidden h-14 w-14 select-none rounded-xl sm:block"
          />
        </div>

        {isLoading ? (
          <div className="mt-4 space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-9 rounded-lg" />
            ))}
          </div>
        ) : (
          <ul className="scrollbar-thin mt-4 max-h-[60vh] divide-y overflow-y-auto rounded-lg border bg-background/50">
            {filtered.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                Không có thể loại khớp.
              </li>
            )}
            {filtered.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate text-sm">{g.name}</span>
                <span className="flex shrink-0 items-center gap-2">
                  {g.mangaCount > 0 ? (
                    <Badge variant="secondary" className="tabular-nums">
                      {formatNumber(g.mangaCount)} truyện
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground">
                      Chưa dùng
                    </Badge>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    aria-label={
                      g.mangaCount > 0
                        ? `Không thể xóa (đang được ${g.mangaCount} truyện dùng)`
                        : `Xóa thể loại ${g.name}`
                    }
                    title={
                      g.mangaCount > 0
                        ? `Không thể xóa — đang được ${g.mangaCount} truyện sử dụng`
                        : "Xóa thể loại này"
                    }
                    disabled={g.mangaCount > 0 || deleting}
                    onClick={() => setPendingDelete(g)}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground" aria-hidden />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Tag className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          Chỉ xóa được thể loại <em>chưa có truyện sử dụng</em> — thể loại đang dùng sẽ bị chặn kèm cảnh báo.
        </p>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={`Xóa thể loại "${pendingDelete?.name ?? ""}"?`}
        description="Nếu thể loại chưa được truyện nào sử dụng, nó sẽ bị xóa vĩnh viễn (danh mục mặc định không tự tạo lại — chỉ seed lần đầu). Thể loại đang được truyện sử dụng sẽ bị hệ thống chặn kèm cảnh báo."
        confirmLabel="Xóa thể loại"
        destructive
        onConfirm={doDelete}
      />
    </div>
  );
}
