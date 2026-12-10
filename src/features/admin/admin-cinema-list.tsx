"use client";

// Admin Cinema — danh sach bo phim (bang du lieu chat, khong phai card lon).

import { useState } from "react";
import { Clapperboard, Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useVideoSeriesList, toastMutationError } from "@/hooks/queries";
import { api } from "@/lib/client/api";
import { formatDateTime } from "@/utils/format";

export function AdminCinemaList() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const list = useVideoSeriesList({ search: search.trim() || undefined, page, pageSize: 20, all: true });

  const togglePublish = async (id: string, next: boolean) => {
    try {
      await api.patch(`/api/video/series/${id}`, { isPublished: next });
      void list.refetch();
    } catch (e) {
      toastMutationError(e, "Đổi trạng thái xuất bản thất bại.");
    }
  };

  const doDelete = async () => {
    if (!deleteTarget) return;
    await api.del(`/api/video/series/${deleteTarget.id}`);
    void list.refetch();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Bộ phim</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{list.data?.total ?? 0} bộ phim trong thư viện Cinema</p>
        </div>
        <a href="#/admin/cinema/new" className="press-feedback inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
          <Plus className="h-4 w-4" aria-hidden /> Thêm phim
        </a>
      </div>

      <Input
        value={search}
        onChange={(e) => { setSearch(e.target.value); setPage(1); }}
        placeholder="Tìm tên phim…"
        aria-label="Tìm bộ phim"
        className="max-w-sm"
      />

      {list.isError ? (
        <ErrorState message="Không tải được danh sách phim." onRetry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-lg" />
          ))}
        </div>
      ) : (list.data?.items ?? []).length === 0 ? (
        <EmptyState icon={Clapperboard} title="Chưa có bộ phim nào" description="Thêm bộ phim đầu tiên, rồi nhập hàng loạt các tập bằng Bulk Importer." action={<Button size="sm" onClick={() => { location.hash = "#/admin/cinema/new"; }}>Thêm phim</Button>} />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">Phim</th>
                <th className="px-3 py-2.5 font-medium">Thể loại</th>
                <th className="px-3 py-2.5 font-medium">Tập</th>
                <th className="px-3 py-2.5 font-medium">Trạng thái</th>
                <th className="px-3 py-2.5 font-medium">Cập nhật</th>
                <th className="px-3 py-2.5 text-right font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {(list.data?.items ?? []).map((s) => (
                <tr key={s.id} className="border-b last:border-0">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-3">
                      <span className="h-14 w-10 shrink-0 overflow-hidden rounded-md border bg-muted">
                        {s.coverUrl ? <img src={s.coverUrl} alt="" className="h-full w-full object-cover" /> : null}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{s.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">{s.genres.join(", ")}</span>
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">{s.genres.length}</td>
                  <td className="px-3 py-2.5 tabular-nums">{s.episodeCount}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <Badge variant={s.isPublished ? "default" : "secondary"}>{s.isPublished ? "Đã xuất bản" : "Bản nháp"}</Badge>
                      <Button
                        variant="ghost" size="icon" className="h-7 w-7"
                        aria-label={s.isPublished ? "Ẩn bộ phim" : "Xuất bản bộ phim"}
                        onClick={() => void togglePublish(s.id, !s.isPublished)}
                      >
                        {s.isPublished ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                      </Button>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">{formatDateTime(s.updatedAt)}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" aria-label={`Quản lý ${s.title}`} onClick={() => { location.hash = `#/admin/cinema/${s.id}`; }}>
                        <Pencil className="h-4 w-4" aria-hidden />
                      </Button>
                      <Button
                        variant="ghost" size="icon" className="text-destructive hover:text-destructive"
                        aria-label={`Xóa ${s.title}`}
                        onClick={() => setDeleteTarget({ id: s.id, title: s.title })}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(list.data?.totalPages ?? 1) > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Trước</Button>
          <span className="text-muted-foreground">Trang {page}/{list.data?.totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= (list.data?.totalPages ?? 1)} onClick={() => setPage((p) => p + 1)}>Tiếp</Button>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(v) => !v && setDeleteTarget(null)}
        title={`Xóa bộ phim "${deleteTarget?.title}"?`}
        description="Toàn bộ tập, nguồn phát, thumbnail và file trên kho lưu trữ của bộ này sẽ bị xóa vĩnh viễn."
        confirmLabel="Xóa vĩnh viễn"
        destructive
        onConfirm={doDelete}
      />
    </div>
  );
}
