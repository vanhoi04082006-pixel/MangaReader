"use client";

// Admin Cinema — Them bo phim moi: thong tin + anh bia rieng + Bulk Episode Importer ngay ben duoi.

import { useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BulkVideoImporter } from "@/features/admin/bulk-video-importer";
import { api, putToR2 } from "@/lib/client/api";
import { toastMutationError } from "@/hooks/queries";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif",
};

export function AdminCinemaNew() {
  const [title, setTitle] = useState("");
  const [alternativeTitles, setAlternativeTitles] = useState("");
  const [description, setDescription] = useState("");
  const [genresText, setGenresText] = useState("");
  const [releaseYear, setReleaseYear] = useState("");
  const [status, setStatus] = useState("ONGOING");
  const [isPublished, setIsPublished] = useState(false);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [seriesId, setSeriesId] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const pickCover = (f: File | null) => {
    setCoverFile(f);
    if (coverPreview) URL.revokeObjectURL(coverPreview);
    setCoverPreview(f ? URL.createObjectURL(f) : null);
  };

  const createSeries = async () => {
    if (!title.trim()) { toast.error("Nhập tên bộ phim."); return; }
    setCreating(true);
    try {
      const created = await api.post<{ id: string }>("/api/video/series", {
        title: title.trim(),
        alternativeTitles: alternativeTitles.trim() || null,
        description: description.trim() || null,
        genres: genresText.split(/[,;]/).map((g) => g.trim()).filter(Boolean).slice(0, 20),
        releaseYear: releaseYear ? parseInt(releaseYear, 10) : null,
        status,
        isPublished,
      });
      setSeriesId(created.id);
      toast.success("Đã tạo bộ phim.");
      if (coverFile) {
        const ext = coverFile.name.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase() ?? ".jpg";
        const mime = MIME_BY_EXT[ext] ?? "image/jpeg";
        const presign = await api.post<{ objectKey: string; uploadUrl: string }>("/api/uploads/presign", {
          kind: "VIDEO_COVER", mangaId: created.id, videoSeriesId: created.id,
          fileName: coverFile.name, mimeType: mime, fileSize: coverFile.size,
        });
        await putToR2(presign.uploadUrl, coverFile, mime);
        await api.post(`/api/video/series/${created.id}/cover`, {
          objectKey: presign.objectKey, fileName: coverFile.name, mimeType: mime, fileSize: coverFile.size,
        });
        toast.success("Đã upload ảnh bìa bộ phim.");
      }
    } catch (e) {
      toastMutationError(e, "Tạo bộ phim thất bại.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Thêm bộ phim</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">Điền thông tin bộ phim, upload ảnh bìa riêng, rồi nhập hàng loạt tập phim bên dưới.</p>
      </div>

      <section className="rounded-xl border bg-card p-5" aria-label="Thông tin bộ phim">
        <div className="grid gap-5 md:grid-cols-[180px_1fr]">
          <div>
            <Label>Ảnh bìa bộ phim (2:3)</Label>
            <button
              type="button"
              onClick={() => coverInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); pickCover(e.dataTransfer.files?.[0] ?? null); }}
              className="mt-2 flex aspect-[2/3] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border border-dashed bg-muted/40 p-3 text-center transition-colors hover:border-primary/50"
              aria-label="Chọn ảnh bìa bộ phim"
            >
              {coverPreview ? (
                 
                <img src={coverPreview} alt="Xem trước ảnh bìa" className="h-full w-full object-cover" />
              ) : (
                <>
                  <ImagePlus className="h-7 w-7 text-muted-foreground" aria-hidden />
                  <span className="text-xs text-muted-foreground">Kéo thả hoặc bấm để chọn ảnh bìa (không tự lấy thumbnail tập)</span>
                </>
              )}
            </button>
            <input
              ref={coverInputRef} type="file" accept="image/*" className="hidden" aria-label="File ảnh bìa"
              onChange={(e) => pickCover(e.target.files?.[0] ?? null)}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="vs-title">Tên bộ phim *</Label>
              <Input id="vs-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="VD: Sister Breeder" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vs-alt">Tên khác</Label>
              <Input id="vs-alt" value={alternativeTitles} onChange={(e) => setAlternativeTitles(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vs-year">Năm phát hành</Label>
              <Input id="vs-year" type="number" min={1900} max={2100} value={releaseYear} onChange={(e) => setReleaseYear(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vs-genres">Thể loại (cách nhau bằng dấu phẩy)</Label>
              <Input id="vs-genres" value={genresText} onChange={(e) => setGenresText(e.target.value)} placeholder="Hentai, Romance, School" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vs-status">Trạng thái</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger id="vs-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ONGOING">Đang ra</SelectItem>
                  <SelectItem value="COMPLETED">Hoàn thành</SelectItem>
                  <SelectItem value="HIATUS">Tạm dừng</SelectItem>
                  <SelectItem value="DROPPED">Ngừng làm</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="vs-desc">Mô tả</Label>
              <textarea
                id="vs-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={4}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:border-primary/60"
              />
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <Switch checked={isPublished} onCheckedChange={setIsPublished} aria-label="Xuất bản ngay" />
              Xuất bản ngay (hiển thị ở Cinema)
            </label>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button onClick={() => void createSeries()} disabled={creating || Boolean(seriesId)} className="gap-2">
            {creating && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {seriesId ? "Đã tạo bộ phim" : "Tạo bộ phim"}
          </Button>
          {seriesId && (
            <span className={cn("text-sm text-emerald-600 dark:text-emerald-400")}>Đã tạo — giờ nhập tập phim bên dưới.</span>
          )}
        </div>
      </section>

      <BulkVideoImporter seriesId={seriesId} />
    </div>
  );
}
