"use client";

// Bulk Video Importer — chon/keo tha hang loat file (anh + video),
// Smart Filename Parser + Automatic Matching, preview chinh sua duoc,
// xac nhan -> tao batch -> upload staging+thumbnail -> worker xu ly.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FolderOpen, Loader2, TriangleAlert, UploadCloud, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, putToR2 } from "@/lib/client/api";
import { pairFiles, type PairedEpisode } from "@/lib/video/filename-parser";
import { COMPRESSION_PROFILES, PROFILE_KEYS, type CompressionProfileKey } from "@/lib/video/profiles";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mkv": "video/x-matroska",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".m4v": "video/x-m4v",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
};

interface RowState {
  key: string;
  episodeNumber: string;
  seasonNumber: number;
  title: string;
  included: boolean;
  uploadState: "idle" | "uploading" | "done" | "error";
  /** 0..100 — tong tien do byte (video + thumbnail) cua item nay */
  uploadPct: number;
  error?: string;
  pair: PairedEpisode;
}

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}

export function BulkVideoImporter({
  seriesId,
  existingNumbers,
  onImported,
}: {
  seriesId: string | null;
  /** Cac "season:episode" da ton tai de danh dau EXISTS trong preview */
  existingNumbers?: Set<string>;
  onImported?: () => void;
}) {
  const [rows, setRows] = useState<RowState[]>([]);
  const [filesByName, setFilesByName] = useState<Map<string, File>>(new Map());
  const [profile, setProfile] = useState<CompressionProfileKey>("balanced");
  const [directMode, setDirectMode] = useState(false);
  const [seasonDefault, setSeasonDefault] = useState(1);
  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const thumbUrls = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) {
      if (r.pair.thumbnail) {
        const f = filesByName.get(r.pair.thumbnail.name);
        if (f) m.set(r.key, URL.createObjectURL(f));
      }
    }
    return m;
     
  }, [rows, filesByName]);

  useEffect(() => {
    return () => {
      for (const u of thumbUrls.values()) URL.revokeObjectURL(u);
    };
  }, [thumbUrls]);

  const ingest = (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    const paired = pairFiles(arr.map((f) => ({ name: f.name, size: f.size })));
    const map = new Map<string, File>();
    for (const f of arr) if (!map.has(f.name)) map.set(f.name, f);
    setFilesByName(map);
    setRows(
      paired.episodes.map((p, i) => ({
        key: `${p.seriesTitle}|${p.season}|${p.episodeNumber}|${i}`,
        episodeNumber: p.episodeNumber ?? "",
        seasonNumber: p.season,
        title: p.episodeNumber ? `Tập ${p.episodeNumber}` : "",
        included: p.status !== "MISSING_VIDEO",
        uploadState: "idle",
        uploadPct: 0,
        pair: p,
      }))
    );
    setDoneCount(0);
  };

  const totalOriginalBytes = useMemo(
    () => rows.reduce((s, r) => s + (r.pair.video?.size ?? 0), 0),
    [rows]
  );
  const includedCount = rows.filter((r) => r.included).length;

  /** % tong the theo byte (chi cac hang da chon nhap) — phuc vu thanh tien trinh tong */
  const overallPct = useMemo(() => {
    let total = 0;
    let done = 0;
    for (const r of rows) {
      if (!r.included) continue;
      const bytes = (r.pair.video?.size ?? 0) + (r.pair.thumbnail?.size ?? 0);
      total += bytes;
      done += (bytes * (r.uploadState === "done" ? 100 : r.uploadPct)) / 100;
    }
    return total > 0 ? Math.round((done / total) * 100) : 0;
  }, [rows]);

  const updateRow = (key: string, patch: Partial<RowState>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const runImport = async () => {
    if (!seriesId) return;
    const selected = rows.filter((r) => r.included && r.pair.video);
    if (selected.length === 0) return;
    setRunning(true);
    setDoneCount(0);
    try {
      const batch = await api.post<{ batch: { id: string }; items: Array<{ id: string; episode_id: string | null; episode_number: string | null; season_number: number; status: string }> }>(
        "/api/video/import/batches",
        {
          seriesId,
          profile,
          items: selected.map((r) => ({
            episodeNumber: r.episodeNumber.trim() || r.pair.episodeNumber || "?",
            seasonNumber: r.seasonNumber || seasonDefault,
            title: r.title.trim() || null,
            videoFilename: r.pair.video?.name ?? null,
            thumbnailFilename: r.pair.thumbnail?.name ?? null,
          })),
        }
      );
      const itemByEp = new Map<string, { id: string; episode_id: string | null; status: string }>();
      for (const it of batch.items) itemByEp.set(`${it.season_number}:${it.episode_number}`, it);

      let done = 0;
      // Upload tuan tu theo couple (concurrency 2 item song song)
      const queue = [...selected];
      const CONC = 2;
      const workers = Array.from({ length: Math.min(CONC, queue.length) }, async () => {
        for (;;) {
          const row = queue.shift();
          if (!row) break;
          const serverItem = itemByEp.get(`${row.seasonNumber}:${row.episodeNumber.trim() || row.pair.episodeNumber}`);
          if (!serverItem || serverItem.status === "SKIPPED_EXISTS" || !serverItem.episode_id) {
            updateRow(row.key, { uploadState: "done", error: serverItem?.status === "SKIPPED_EXISTS" ? "Tập đã tồn tại — bỏ qua" : undefined });
            done += 1; setDoneCount(done);
            continue;
          }
          updateRow(row.key, { uploadState: "uploading", error: undefined });
          try {
            const videoFile = filesByName.get(row.pair.video!.name)!;
            const thumbFile = row.pair.thumbnail ? filesByName.get(row.pair.thumbnail.name) : undefined;
            const totalItemBytes = videoFile.size + (thumbFile?.size ?? 0);
            let videoLoaded = 0;
            let thumbLoaded = 0;
            let lastPct = -1;
            const reportPct = () => {
              const pct = Math.min(100, Math.round(((videoLoaded + thumbLoaded) / Math.max(1, totalItemBytes)) * 100));
              if (pct !== lastPct) {
                lastPct = pct;
                updateRow(row.key, { uploadPct: pct });
              }
            };
            const vMime = MIME_BY_EXT[extOf(videoFile.name)] ?? "video/mp4";
            const vPre = await api.post<{ objectKey: string; uploadUrl: string }>("/api/uploads/presign", {
              kind: "VIDEO_STAGING", mangaId: seriesId, videoSeriesId: seriesId, videoEpisodeId: serverItem.episode_id,
              fileName: videoFile.name, mimeType: vMime, fileSize: videoFile.size,
            });
            await putToR2(vPre.uploadUrl, videoFile, vMime, (loaded) => {
              videoLoaded = loaded;
              reportPct();
            });

            let thumbKey: string | null = null;
            let thumbSize: number | null = null;
            if (thumbFile) {
              const tMime = MIME_BY_EXT[extOf(thumbFile.name)] ?? "image/jpeg";
              const tPre = await api.post<{ objectKey: string; uploadUrl: string }>("/api/uploads/presign", {
                kind: "EPISODE_THUMBNAIL", mangaId: seriesId, videoSeriesId: seriesId, videoEpisodeId: serverItem.episode_id,
                fileName: thumbFile.name, mimeType: tMime, fileSize: thumbFile.size,
              });
              await putToR2(tPre.uploadUrl, thumbFile, tMime, (loaded) => {
                thumbLoaded = loaded;
                reportPct();
              });
              thumbKey = tPre.objectKey;
              thumbSize = thumbFile.size;
            }
            updateRow(row.key, { uploadPct: 100 });
            await api.post(`/api/video/import/items/${serverItem.id}/uploaded`, {
              stagingObjectKey: vPre.objectKey,
              stagingFileSize: videoFile.size,
              thumbnailObjectKey: thumbKey,
              thumbnailFileSize: thumbSize,
              direct: directMode,
            });
            updateRow(row.key, { uploadState: "done" });
          } catch (e) {
            updateRow(row.key, {
              uploadState: "error",
              error: e instanceof Error ? e.message : "Upload thất bại",
            });
          }
          done += 1;
          setDoneCount(done);
        }
      });
      await Promise.all(workers);
      toast.success(`Đã đưa ${done} tập vào hàng đợi xử lý. Worker sẽ nén và upload.`);
      onImported?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Tạo batch import thất bại.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="rounded-xl border bg-card p-5" aria-label="Nhập tập phim hàng loạt">
      <h2 className="text-lg font-bold tracking-tight">Nhập tập phim hàng loạt</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Chọn đồng thời file video và ảnh thumbnail — hệ thống tự nhận diện số tập và ghép từng cặp theo tên file,
        không phụ thuộc thứ tự bạn chọn. Video gốc được tải lên kho lưu trữ làm staging, worker sẽ nén và thay bằng bản AV1.
      </p>

      {!seriesId && (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Tạo bộ phim trước rồi quay lại đây để nhập tập (hoặc dùng nút “Thêm phim” ở trang này).
        </p>
      )}

      <div
        role="button"
        tabIndex={0}
        aria-label="Chọn file video và ảnh để nhập"
        onClick={() => seriesId && inputRef.current?.click()}
        onKeyDown={(e) => { if (e.key === "Enter" && seriesId) inputRef.current?.click(); }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (seriesId) ingest(e.dataTransfer.files);
        }}
        className={cn(
          "mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/30 px-4 py-10 text-center transition-colors",
          dragOver ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
          !seriesId && "pointer-events-none opacity-50"
        )}
      >
        <UploadCloud className="h-8 w-8 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">Kéo thả hoặc bấm để chọn file video + ảnh</p>
        <p className="text-xs text-muted-foreground">
          Hỗ trợ MP4/MKV/WebM/MOV/AVI/M4V và JPG/PNG/WebP/AVIF — đặt tên kiểu “Tên phim - 01.mp4” kèm “Tên phim - 01.jpg” để tự ghép.
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/*,image/*"
          className="hidden"
          aria-label="Chọn file video và thumbnail"
          onChange={(e) => {
            if (e.target.files) ingest(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {rows.length > 0 && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Season mặc định</span>
              <Input
                type="number" min={0} max={100} className="w-20"
                value={seasonDefault}
                onChange={(e) => setSeasonDefault(Math.max(0, parseInt(e.target.value || "1", 10) || 1))}
                aria-label="Số season mặc định"
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Hồ sơ nén</span>
              <Select value={profile} onValueChange={(v) => setProfile(v as CompressionProfileKey)}>
                <SelectTrigger className="w-52" aria-label="Hồ sơ nén">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROFILE_KEYS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {COMPRESSION_PROFILES[k].label} — {COMPRESSION_PROFILES[k].description}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={directMode}
                onCheckedChange={(v) => setDirectMode(v === true)}
                disabled={running}
                aria-label="Upload trực tiếp không nén"
              />
              <span>
                Upload trực tiếp, không nén
                <span className="block text-xs text-muted-foreground">Phát ngay bằng file gốc, không cần worker</span>
              </span>
            </label>
            <span className="text-sm text-muted-foreground">
              {rows.length} tập nhận diện · {includedCount} sẽ nhập · tổng video gốc {(totalOriginalBytes / 1e9).toFixed(2)} GB
              {running ? ` · đã tải ${overallPct}%` : ""}
            </span>
          </div>

          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Nhập</th>
                  <th className="px-3 py-2 font-medium">Thumbnail</th>
                  <th className="px-3 py-2 font-medium">Số tập</th>
                  <th className="px-3 py-2 font-medium">Tên tập</th>
                  <th className="px-3 py-2 font-medium">Video</th>
                  <th className="px-3 py-2 font-medium">Trạng thái ghép</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const existsKey = `${row.seasonNumber}:${row.episodeNumber}`;
                  const exists = existingNumbers?.has(existsKey);
                  return (
                    <tr key={row.key} className="border-b last:border-0">
                      <td className="px-3 py-2">
                        <Checkbox
                          checked={row.included}
                          disabled={!row.pair.video || running}
                          onCheckedChange={(v) => updateRow(row.key, { included: v === true })}
                          aria-label={`Nhập tập ${row.episodeNumber || "?"}`}
                        />
                      </td>
                      <td className="px-3 py-2">
                        {thumbUrls.get(row.key) ? (
                           
                          <img src={thumbUrls.get(row.key)} alt="" className="h-10 w-16 rounded object-cover" />
                        ) : (
                          <span className="flex h-10 w-16 items-center justify-center rounded bg-muted text-[10px] text-muted-foreground">Chưa có</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          <Input
                            className="w-16" value={row.episodeNumber}
                            onChange={(e) => updateRow(row.key, { episodeNumber: e.target.value })}
                            aria-label="Số tập"
                            disabled={running}
                          />
                          <Input
                            type="number" min={0} max={100} className="w-14" value={row.seasonNumber}
                            onChange={(e) => updateRow(row.key, { seasonNumber: parseInt(e.target.value || "1", 10) || 1 })}
                            aria-label="Số season"
                            disabled={running}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          className="min-w-32" value={row.title}
                          onChange={(e) => updateRow(row.key, { title: e.target.value })}
                          placeholder={`Tập ${row.episodeNumber || "?"}`}
                          aria-label="Tên tập"
                          disabled={running}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <span className="block max-w-44 truncate font-mono text-xs" title={row.pair.video?.name}>
                          {row.pair.video?.name ?? "— thiếu video —"}
                        </span>
                        {row.pair.video && (
                          <span className="text-[11px] text-muted-foreground">{(row.pair.video.size / 1024 / 1024).toFixed(1)} MB</span>
                        )}
                        {row.uploadState === "uploading" && (
                          <span className="mt-1.5 block w-44 max-w-full">
                            <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
                              <span className="block h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${row.uploadPct}%` }} />
                            </span>
                            <span className="mt-0.5 block text-[11px] tabular-nums text-muted-foreground">
                              Đang tải… {row.uploadPct}%
                            </span>
                          </span>
                        )}
                        {row.uploadState === "done" && (
                          <span className="mt-0.5 block text-[11px] font-medium text-emerald-600 dark:text-emerald-400">Đã tải lên ✓</span>
                        )}
                        {row.uploadState === "done" && <Check className="mt-0.5 h-3.5 w-3.5 text-emerald-500" aria-label="Đã tải lên" />}
                        {row.uploadState === "error" && <span className="mt-0.5 block max-w-44 truncate text-[11px] text-destructive" title={row.error}>{row.error}</span>}
                      </td>
                      <td className="px-3 py-2">
                        {exists ? (
                          <Badge variant="secondary">Đã tồn tại</Badge>
                        ) : (
                          <PairBadge row={row} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void runImport()} disabled={running || !seriesId || includedCount === 0} className="gap-2">
              {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FolderOpen className="h-4 w-4" aria-hidden />}
              {running ? `Đang tải lên… (${doneCount}/${includedCount}) · ${overallPct}%` : `Bắt đầu nhập ${includedCount} tập`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => { setRows([]); setFilesByName(new Map()); }} disabled={running} className="gap-1.5">
              <X className="h-3.5 w-3.5" aria-hidden /> Xóa danh sách
            </Button>
            <span className="text-xs text-muted-foreground">
              Thiếu thumbnail: worker sẽ tự trích frame. Thiếu video: tập không được nhập.
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

function PairBadge({ row }: { row: RowState }) {
  const p = row.pair;
  switch (p.status) {
    case "MATCHED":
      return <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Đã ghép</Badge>;
    case "MISSING_THUMBNAIL":
      return <Badge variant="secondary">Thiếu thumbnail — sẽ trích frame</Badge>;
    case "MISSING_VIDEO":
      return <Badge variant="destructive">Thiếu video</Badge>;
    case "DUPLICATE_VIDEO":
      return <Badge variant="destructive">Trùng video</Badge>;
    case "DUPLICATE_THUMBNAIL":
      return <Badge variant="secondary">Trùng thumbnail</Badge>;
    default:
      return <Badge variant="outline">Cần xem lại</Badge>;
  }
}
