"use client";

// Admin Cinema — Hang doi xu ly (jobs): tien do, dung luong goc/da nen, loi, huy/retry.

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { ListVideo } from "lucide-react";
import { api } from "@/lib/client/api";
import { toastMutationError } from "@/hooks/queries";
import { formatBytes, formatDateTime } from "@/utils/format";
import { toast } from "sonner";

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  COMPLETED: "default",
  FAILED: "destructive",
  CANCELLED: "outline",
  QUEUED: "secondary",
};

export function AdminCinemaQueue() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("all");
  const jobs = useQuery({
    queryKey: ["video-jobs", status],
    queryFn: async () => {
      const q = status === "all" ? "" : `?status=${encodeURIComponent(status)}`;
      return api.get<{ items: any[] }>(`/api/video/jobs${q}`);
    },
    refetchInterval: 5000,
  });

  const act = async (path: string, msg: string) => {
    try {
      await api.post(path, {});
      toast.success(msg);
      void qc.invalidateQueries({ queryKey: ["video-jobs"] });
    } catch (e) {
      toastMutationError(e, "Thao tác thất bại.");
    }
  };

  const items = jobs.data?.items ?? [];
  const savedBytes = items.reduce((s: number, j: any) => s + Math.max(0, (j.original_size ?? 0) - (j.compressed_size ?? 0)), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Hàng đợi xử lý</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Worker local nén AV1 + Opus rồi upload bản đã nén; dung lượng đã tiết kiệm ở danh sách này: {formatBytes(savedBytes)}
          </p>
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44" aria-label="Lọc trạng thái job">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Mọi trạng thái</SelectItem>
            <SelectItem value="QUEUED">Đang chờ (QUEUED)</SelectItem>
            <SelectItem value="ANALYZING">Đang phân tích</SelectItem>
            <SelectItem value="ENCODING">Đang nén</SelectItem>
            <SelectItem value="VALIDATING">Đang kiểm tra</SelectItem>
            <SelectItem value="UPLOADING">Đang tải lên</SelectItem>
            <SelectItem value="VERIFYING">Đang xác minh</SelectItem>
            <SelectItem value="COMPLETED">Hoàn thành</SelectItem>
            <SelectItem value="FAILED">Thất bại</SelectItem>
            <SelectItem value="CANCELLED">Đã hủy</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {jobs.isError ? (
        <ErrorState message="Không tải được hàng đợi xử lý." onRetry={() => void jobs.refetch()} />
      ) : jobs.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-lg" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={ListVideo} title="Hàng đợi trống" description="Nhập tập phim ở module Cinema — các job nén sẽ xuất hiện tại đây." />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-3 py-2.5 font-medium">Job</th>
                <th className="px-3 py-2.5 font-medium">Hồ sơ</th>
                <th className="px-3 py-2.5 font-medium">Trạng thái</th>
                <th className="px-3 py-2.5 font-medium">Tiến độ</th>
                <th className="px-3 py-2.5 font-medium">Dung lượng gốc → đã nén</th>
                <th className="px-3 py-2.5 font-medium">Tạo lúc</th>
                <th className="px-3 py-2.5 text-right font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {items.map((j: any) => (
                <tr key={j.id} className="border-b align-top last:border-0">
                  <td className="px-3 py-2.5">
                    <span className="font-mono text-xs">{String(j.id).slice(0, 8)}…</span>
                    <span className="block text-[11px] text-muted-foreground">Tập {String(j.episode_id).slice(0, 8)}…</span>
                    {j.error && <span className="mt-0.5 block max-w-56 truncate text-[11px] text-destructive" title={j.error}>{j.error}</span>}
                  </td>
                  <td className="px-3 py-2.5">{j.profile}</td>
                  <td className="px-3 py-2.5">
                    <Badge variant={STATUS_VARIANT[j.status] ?? "secondary"}>{j.stage ?? j.status}</Badge>
                  </td>
                  <td className="min-w-36 px-3 py-2.5">
                    <Progress value={j.progress_pct ?? 0} className="h-2" aria-label={`Tiến độ ${j.progress_pct ?? 0}%`} />
                    <span className="mt-0.5 block text-[11px] tabular-nums text-muted-foreground">
                      {j.progress_pct ?? 0}%{j.encoding_duration_sec ? ` · nén ${j.encoding_duration_sec}s` : ""}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {j.original_size ? formatBytes(Number(j.original_size)) : "—"}
                    {j.compressed_size ? (
                      <>
                        {" → "}
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">{formatBytes(Number(j.compressed_size))}</span>
                      </>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">{formatDateTime(j.created_at)}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex justify-end gap-1">
                      {(j.status === "FAILED" || j.status === "CANCELLED") && (
                        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void act(`/api/video/jobs/${j.id}/retry`, "Đã đưa job về hàng đợi.")}>
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Thử lại
                        </Button>
                      )}
                      {!["COMPLETED", "FAILED", "CANCELLED"].includes(j.status) && (
                        <Button variant="outline" size="sm" className="gap-1.5 text-destructive hover:text-destructive" onClick={() => void act(`/api/video/jobs/${j.id}/cancel`, "Đã hủy job (worker sẽ dừng ở lần báo cáo tiến độ kế).")}>
                          <Ban className="h-3.5 w-3.5" aria-hidden /> Hủy
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
