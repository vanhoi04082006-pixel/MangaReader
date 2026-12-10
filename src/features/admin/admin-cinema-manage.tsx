"use client";

// Admin Cinema — quan ly 1 bo phim: sua thong tin, doi bia, bang tap, them tap, importer, jobs cua bo.

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { BackButton } from "@/components/common/back-button";
import { BulkVideoImporter } from "@/features/admin/bulk-video-importer";
import { api, putToR2 } from "@/lib/client/api";
import { useVideoSeriesDetail, toastMutationError } from "@/hooks/queries";
import { formatDuration as fmtDur } from "@/features/cinema/cinema-shared";
import { toast } from "sonner";

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif",
};

export function AdminCinemaManage({ seriesId }: { seriesId: string }) {
  const qc = useQueryClient();
  const detail = useVideoSeriesDetail(seriesId, { all: true });
  const [saving, setSaving] = useState(false);
  const [deleteEpTarget, setDeleteEpTarget] = useState<{ id: string; label: string } | null>(null);
  const [newEp, setNewEp] = useState({ episodeNumber: "", seasonNumber: "1", title: "" });
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const s = detail.data;
  const refresh = () => {
    void detail.refetch();
    void qc.invalidateQueries({ queryKey: ["video-series"] });
  };

  if (detail.isLoading || !s) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  const saveInfo = async (form: FormData) => {
    const title = String(form.get("title") ?? "").trim();
    if (!title) { toast.error("Tên bộ phim không được trống."); return; }
    setSaving(true);
    try {
      await api.patch(`/api/video/series/${seriesId}`, {
        title,
        alternativeTitles: String(form.get("alternativeTitles") ?? "").trim() || null,
        description: String(form.get("description") ?? "").trim() || null,
        genres: String(form.get("genres") ?? "").split(/[,;]/).map((g) => g.trim()).filter(Boolean).slice(0, 20),
        releaseYear: String(form.get("releaseYear") ?? "").trim() ? parseInt(String(form.get("releaseYear")), 10) : null,
        status: String(form.get("status") ?? "ONGOING"),
        isPublished: form.get("isPublished") === "on",
      });
      toast.success("Đã lưu thông tin bộ phim.");
      refresh();
    } catch (e) {
      toastMutationError(e, "Lưu thất bại.");
    } finally {
      setSaving(false);
    }
  };

  const changeCover = async (file: File) => {
    try {
      const ext = file.name.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase() ?? ".jpg";
      const mime = MIME_BY_EXT[ext] ?? "image/jpeg";
      const presign = await api.post<{ objectKey: string; uploadUrl: string }>("/api/uploads/presign", {
        kind: "VIDEO_COVER", mangaId: seriesId, videoSeriesId: seriesId,
        fileName: file.name, mimeType: mime, fileSize: file.size,
      });
      await putToR2(presign.uploadUrl, file, mime);
      await api.post(`/api/video/series/${seriesId}/cover`, {
        objectKey: presign.objectKey, fileName: file.name, mimeType: mime, fileSize: file.size,
      });
      toast.success("Đã đổi ảnh bìa.");
      refresh();
    } catch (e) {
      toastMutationError(e, "Đổi ảnh bìa thất bại.");
    }
  };

  const addEpisode = async () => {
    if (!newEp.episodeNumber.trim()) { toast.error("Nhập số tập."); return; }
    try {
      await api.post(`/api/video/series/${seriesId}/episodes`, {
        episodeNumber: newEp.episodeNumber.trim(),
        seasonNumber: parseInt(newEp.seasonNumber || "1", 10) || 1,
        title: newEp.title.trim() || null,
      });
      setNewEp({ episodeNumber: "", seasonNumber: "1", title: "" });
      toast.success("Đã thêm tập (bản nháp).");
      refresh();
    } catch (e) {
      toastMutationError(e, "Thêm tập thất bại.");
    }
  };

  const toggleEpPublish = async (id: string, next: boolean) => {
    try {
      await api.patch(`/api/video/episodes/${id}`, { isPublished: next });
      refresh();
    } catch (e) {
      toastMutationError(e, "Đổi xuất bản thất bại.");
    }
  };

  const deleteEpisode = async () => {
    if (!deleteEpTarget) return;
    await api.del(`/api/video/episodes/${deleteEpTarget.id}`);
    toast.success("Đã xóa tập.");
    refresh();
  };

  const existingNumbers = new Set(s.episodes.map((e) => `${e.seasonNumber}:${e.episodeNumber}`));

  return (
    <div className="space-y-6">
      <BackButton fallback="/admin/cinema" />
      <h1 className="text-2xl font-extrabold tracking-tight">Quản lý: {s.title}</h1>

      <form
        className="rounded-xl border bg-card p-5"
        onSubmit={(e) => { e.preventDefault(); void saveInfo(new FormData(e.currentTarget)); }}
      >
        <div className="grid gap-5 md:grid-cols-[180px_1fr]">
          <div>
            <Label>Ảnh bìa (2:3)</Label>
            <button
              type="button"
              onClick={() => coverInputRef.current?.click()}
              className="relative mt-2 block aspect-[2/3] w-full overflow-hidden rounded-lg border bg-muted"
              aria-label="Đổi ảnh bìa bộ phim"
            >
              {s.coverUrl ? (
                <img src={s.coverUrl} alt={`Bìa ${s.title}`} className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full items-center justify-center text-xs text-muted-foreground">Chưa có bìa</span>
              )}
              <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/60 py-1 text-[11px] font-medium text-white">
                <ImagePlus className="h-3.5 w-3.5" aria-hidden /> Đổi ảnh bìa
              </span>
            </button>
            <input
              ref={coverInputRef} type="file" accept="image/*" className="hidden" aria-label="File ảnh bìa mới"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void changeCover(f);
                e.target.value = "";
              }}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="ms-title">Tên bộ phim</Label>
              <Input id="ms-title" name="title" defaultValue={s.title} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ms-alt">Tên khác</Label>
              <Input id="ms-alt" name="alternativeTitles" defaultValue={s.alternativeTitles ?? ""} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ms-year">Năm phát hành</Label>
              <Input id="ms-year" name="releaseYear" type="number" min={1900} max={2100} defaultValue={s.releaseYear ?? ""} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ms-genres">Thể loại (phẩy)</Label>
              <Input id="ms-genres" name="genres" defaultValue={s.genres.join(", ")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ms-status">Trạng thái</Label>
              <Select name="status" defaultValue={s.status}>
                <SelectTrigger id="ms-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ONGOING">Đang ra</SelectItem>
                  <SelectItem value="COMPLETED">Hoàn thành</SelectItem>
                  <SelectItem value="HIATUS">Tạm dừng</SelectItem>
                  <SelectItem value="DROPPED">Ngừng làm</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="ms-desc">Mô tả</Label>
              <textarea
                id="ms-desc" name="description" rows={4} defaultValue={s.description ?? ""}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:border-primary/60"
              />
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <Switch name="isPublished" defaultChecked={s.isPublished} aria-label="Xuất bản bộ phim" />
              Xuất bản bộ phim
            </label>
          </div>
        </div>
        <div className="mt-4">
          <Button type="submit" disabled={saving} className="gap-2">
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Lưu thông tin
          </Button>
        </div>
      </form>

      <section className="rounded-xl border bg-card p-5" aria-label="Danh sách tập">
        <h2 className="text-lg font-bold tracking-tight">Tập phim ({s.episodes.length})</h2>
        <div className="mt-3 overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">Tập</th>
                <th className="px-3 py-2 font-medium">Tên</th>
                <th className="px-3 py-2 font-medium">Thời lượng</th>
                <th className="px-3 py-2 font-medium">Trạng thái xử lý</th>
                <th className="px-3 py-2 font-medium">Xuất bản</th>
                <th className="px-3 py-2 text-right font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {s.episodes.map((e) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className="px-3 py-2 font-mono">
                    {e.seasonNumber > 1 ? `S${e.seasonNumber} · ` : ""}Tập {e.episodeNumber}
                  </td>
                  <td className="px-3 py-2">{e.title ?? "—"}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtDur(e.durationSec)}</td>
                  <td className="px-3 py-2">
                    <Badge variant={e.processingStatus === "READY" ? "default" : e.processingStatus === "FAILED" ? "destructive" : "secondary"}>
                      {e.processingStatus}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <Switch
                      checked={e.isPublished}
                      disabled={e.processingStatus !== "READY"}
                      onCheckedChange={(v) => void toggleEpPublish(e.id, v)}
                      aria-label={`Xuất bản tập ${e.episodeNumber}`}
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      variant="ghost" size="icon" className="text-destructive hover:text-destructive"
                      aria-label={`Xóa tập ${e.episodeNumber}`}
                      onClick={() => setDeleteEpTarget({ id: e.id, label: `Tập ${e.episodeNumber}` })}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </Button>
                  </td>
                </tr>
              ))}
              {s.episodes.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">Chưa có tập nào — nhập hàng loạt bên dưới.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="ne-num">Số tập mới</Label>
            <Input id="ne-num" className="w-24" value={newEp.episodeNumber} onChange={(e) => setNewEp((p) => ({ ...p, episodeNumber: e.target.value }))} placeholder="VD: 1" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ne-season">Season</Label>
            <Input id="ne-season" type="number" min={0} max={100} className="w-20" value={newEp.seasonNumber} onChange={(e) => setNewEp((p) => ({ ...p, seasonNumber: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ne-title">Tên tập (tùy chọn)</Label>
            <Input id="ne-title" className="w-52" value={newEp.title} onChange={(e) => setNewEp((p) => ({ ...p, title: e.target.value }))} />
          </div>
          <Button variant="outline" size="sm" onClick={() => void addEpisode()}>Thêm tập trống</Button>
        </div>
      </section>

      <BulkVideoImporter seriesId={seriesId} existingNumbers={existingNumbers} onImported={refresh} />

      <ConfirmDialog
        open={deleteEpTarget !== null}
        onOpenChange={(v) => !v && setDeleteEpTarget(null)}
        title={`Xóa ${deleteEpTarget?.label ?? "tập này"}?`}
        description="Video, thumbnail và mọi file trên kho lưu trữ của tập sẽ bị xóa vĩnh viễn."
        confirmLabel="Xóa tập"
        destructive
        onConfirm={deleteEpisode}
      />
    </div>
  );
}
