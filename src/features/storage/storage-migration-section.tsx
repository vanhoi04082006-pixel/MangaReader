"use client";

// =============================================================
// Storage Migration — di chuyen objects giua cac kho:
// xem truoc (dry-run) -> tao job -> chay theo batch co tien do,
// tam dung / chay tiep / huy. Chi xoa nguon khi tu chon va da
// verify o dich (size khop + doc duoc).
// =============================================================

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Ban,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ScanSearch,
  TriangleAlert,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EmptyState } from "@/components/common/states";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useStorageMigrations, useStorageProviders, qk, toastMutationError } from "@/hooks/queries";
import { api } from "@/lib/client/api";
import { formatBytes, formatDateTime, formatNumber } from "@/utils/format";
import type { StorageMigrationDto, StorageProviderDto } from "@/types";

interface MangaOption {
  id: string;
  title: string;
}

interface DryRunPlan {
  totalCount: number;
  totalBytes: number;
  alreadyAtDest: number;
  sourceCode: string;
  destCode: string;
  deleteSource: boolean;
  sampleKeys: string[];
}

const STATUS_LABEL: Record<string, string> = {
  PLANNED: "Chờ chạy",
  RUNNING: "Đang chạy",
  PAUSED: "Đã tạm dừng",
  COMPLETED: "Hoàn thành",
  COMPLETED_WITH_ERRORS: "Hoàn thành (có lỗi)",
  CANCELLED: "Đã hủy",
  FAILED: "Thất bại",
};

export function StorageMigrationSection({
  sourcePreset,
}: {
  sourcePreset?: string;
}) {
  const qc = useQueryClient();
  const { data: overview } = useStorageProviders();
  const { data: migrationsData, refetch } = useStorageMigrations();
  const providers: StorageProviderDto[] = overview?.providers ?? [];

  const [sourceId, setSourceId] = useState("");
  const [destId, setDestId] = useState("");
  const [mangaId, setMangaId] = useState("all");
  const [mangas, setMangas] = useState<MangaOption[]>([]);
  const [deleteSource, setDeleteSource] = useState(false);
  const [plan, setPlan] = useState<DryRunPlan | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<StorageMigrationDto | null>(null);
  const [cancelTarget, setCancelTarget] = useState<StorageMigrationDto | null>(null);
  const stopRef = useRef(false);

  useEffect(() => {
    if (sourcePreset) setSourceId(sourcePreset);
  }, [sourcePreset]);

  useEffect(() => {
    let cancelled = false;
    // API mangas gioi han pageSize <= 60 — lay theo vong lap phan trang (toi da 300 truyen dau)
    (async () => {
      const all: MangaOption[] = [];
      for (let page = 1; page <= 5; page++) {
        try {
          const res = await api.get<{ items: MangaOption[] }>(`/api/mangas?page=${page}&pageSize=60&sort=title`);
          const items = res.items ?? [];
          all.push(...items);
          if (items.length < 60) break;
        } catch {
          break;
        }
      }
      if (!cancelled) setMangas(all);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: qk.storageMigrations });
    void qc.invalidateQueries({ queryKey: qk.storageProviders });
    void qc.invalidateQueries({ queryKey: qk.storageStats });
  };

  const canPlan = sourceId && destId && sourceId !== destId;

  const runDryRun = async () => {
    if (!canPlan) return;
    setBusy("dryrun");
    setPlan(null);
    try {
      const res = await api.post<DryRunPlan>("/api/storage/migrations", {
        sourceProviderId: sourceId,
        destProviderId: destId,
        mangaId: mangaId !== "all" ? mangaId : undefined,
        deleteSource,
        dryRun: true,
      });
      setPlan(res);
      toast.success(
        `Dry-run: ${formatNumber(res.totalCount)} files (${formatBytes(res.totalBytes)}) sẽ được di chuyển ${res.sourceCode} → ${res.destCode}.`
      );
    } catch (err) {
      toastMutationError(err, "Xem trước thất bại.");
    } finally {
      setBusy(null);
    }
  };

  const runJobLoop = async (jobId: string) => {
    stopRef.current = false;
    setBusy(`run:${jobId}`);
    try {
      for (;;) {
        const res = await api.post<{ migration: StorageMigrationDto }>(
          `/api/storage/migrations/${jobId}/run`,
          { batchSize: 25 }
        );
        setActiveJob(res.migration);
        invalidate();
        const m = res.migration;
        if (m.status === "COMPLETED" || m.status === "COMPLETED_WITH_ERRORS" || m.status === "CANCELLED") {
          if (m.status === "COMPLETED_WITH_ERRORS") {
            toast.warning(`Di chuyển xong với ${formatNumber(m.failedCount)} lỗi. Xem chi tiết trong nhật ký job.`);
          } else if (m.status === "COMPLETED") {
            toast.success(`Đã di chuyển ${formatNumber(m.completedCount)} files.`);
          }
          break;
        }
        if (stopRef.current) break;
        // Job con batch tiep theo (status PLANNED sau moi batch) — nghi ngan roi chay tiep
        await new Promise((r) => setTimeout(r, 300));
      }
    } catch (err) {
      toastMutationError(err, "Chạy di chuyển thất bại.");
    } finally {
      setBusy(null);
      void refetch();
    }
  };

  const createAndRun = async () => {
    if (!canPlan) return;
    setBusy("create");
    try {
      const res = await api.post<{ migration: StorageMigrationDto }>("/api/storage/migrations", {
        sourceProviderId: sourceId,
        destProviderId: destId,
        mangaId: mangaId !== "all" ? mangaId : undefined,
        deleteSource,
        dryRun: false,
      });
      setActiveJob(res.migration);
      invalidate();
      void runJobLoop(res.migration.id);
    } catch (err) {
      toastMutationError(err, "Tạo job di chuyển thất bại.");
      setBusy(null);
    }
  };

  const pauseJob = async (job: StorageMigrationDto) => {
    stopRef.current = true;
    try {
      const res = await api.post<{ migration: StorageMigrationDto }>(
        `/api/storage/migrations/${job.id}/pause`,
        {}
      );
      setActiveJob(res.migration);
      toast.info("Đã tạm dừng job (hiệu lực từ batch kế tiếp).");
      invalidate();
    } catch (err) {
      toastMutationError(err, "Tạm dừng thất bại.");
    }
  };

  const resumeJob = async (job: StorageMigrationDto) => {
    try {
      await api.post(`/api/storage/migrations/${job.id}/resume`, {});
      invalidate();
      void runJobLoop(job.id);
    } catch (err) {
      toastMutationError(err, "Chạy tiếp thất bại.");
    }
  };

  const cancelJob = async () => {
    if (!cancelTarget) return;
    stopRef.current = true;
    await api.post(`/api/storage/migrations/${cancelTarget.id}/cancel`, {});
    toast.success("Đã hủy job di chuyển.");
    setActiveJob((cur) => (cur?.id === cancelTarget.id ? { ...cur, status: "CANCELLED" } : cur));
    invalidate();
  };

  const jobs = migrationsData?.items ?? [];
  const jobName = (id: string | null) => {
    if (!id) return "(env)";
    const p = providers.find((x) => x.id === id || x.code === id);
    return p ? `${p.code}` : id.slice(0, 8);
  };

  return (
    <section id="storage-migration" aria-label="Di chuyển dữ liệu giữa các kho" className="rounded-xl border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold">
            <ArrowLeftRight className="h-4.5 w-4.5 text-primary" />
            Di chuyển dữ liệu giữa các kho
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Copy → verify kích thước/đọc được ở kho đích → mới cập nhật database.
            Nguồn chỉ bị xóa nếu bạn chủ động chọn và chỉ sau khi verify thành công từng file.
          </p>
        </div>
        <img
          src="/mascots/sweeping.png"
          alt=""
          aria-hidden
          className="pointer-events-none hidden h-16 w-16 select-none rounded-2xl md:block"
        />
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="mig-source">Kho nguồn</Label>
          <Select value={sourceId} onValueChange={setSourceId}>
            <SelectTrigger id="mig-source">
              <SelectValue placeholder="Chọn kho nguồn" />
            </SelectTrigger>
            <SelectContent>
              {providers.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name} ({formatBytes(p.usedBytes)})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mig-dest">Kho đích</Label>
          <Select value={destId} onValueChange={setDestId}>
            <SelectTrigger id="mig-dest">
              <SelectValue placeholder="Chọn kho đích" />
            </SelectTrigger>
            <SelectContent>
              {providers.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name} (trống {formatBytes(p.availableBytes)})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mig-manga">Phạm vi truyện (tùy chọn)</Label>
          <Select value={mangaId} onValueChange={setMangaId}>
            <SelectTrigger id="mig-manga">
              <SelectValue placeholder="Toàn bộ thư viện" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Toàn bộ thư viện</SelectItem>
              {mangas.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-end pb-1">
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={deleteSource}
              onCheckedChange={(v) => setDeleteSource(v === true)}
              aria-label="Xóa dữ liệu ở kho nguồn sau khi verify"
              className="mt-0.5"
            />
            <span>
              Xóa ở kho nguồn sau khi verify
              <span className="block text-xs text-muted-foreground">Mặc định tắt — giữ nguyên cả hai bản cho an toàn</span>
            </span>
          </label>
        </div>
      </div>

      {deleteSource && (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          Các object sẽ bị xóa khỏi kho nguồn SAU KHI đã copy và verify thành công tại kho đích. Hành động chạy job này dùng quyền phá hoại (bắt buộc phiên admin nghiêm ngặt).
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="gap-2" disabled={!canPlan || busy !== null} onClick={() => void runDryRun()}>
          {busy === "dryrun" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanSearch className="h-4 w-4" />}
          Xem trước (dry-run)
        </Button>
        <Button size="sm" className="gap-2" disabled={!canPlan || busy !== null} onClick={() => void createAndRun()}>
          <Play className="h-4 w-4" /> Tạo job và chạy
        </Button>
        <Button size="sm" variant="ghost" className="gap-2" onClick={() => void refetch()}>
          <RefreshCw className="h-4 w-4" /> Làm mới danh sách job
        </Button>
      </div>

      {plan && (
        <div className="mt-4 rounded-lg border bg-background/50 p-4 text-sm" role="status">
          <p className="font-semibold">
            Kết quả xem trước: {formatNumber(plan.totalCount)} files · {formatBytes(plan.totalBytes)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {plan.sourceCode} → {plan.destCode}
            {plan.alreadyAtDest > 0 ? ` · Đã ở kho đích: ${formatNumber(plan.alreadyAtDest)} files (bỏ qua)` : ""}
            {plan.deleteSource ? " · Sẽ xóa bản nguồn sau verify" : " · Giữ nguyên bản nguồn"}
          </p>
          {plan.sampleKeys.length > 0 && (
            <ul className="mt-2 max-h-28 overflow-y-auto font-mono text-[11px] text-muted-foreground">
              {plan.sampleKeys.map((k) => (
                <li key={k} className="truncate">{k}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {activeJob && (
        <div className="mt-4 rounded-lg border bg-background/50 p-4" role="status" aria-label="Tiến độ job đang chạy">
          <JobProgress job={activeJob} />
        </div>
      )}

      <div className="mt-5">
        <h3 className="text-sm font-semibold">Job di chuyển gần đây</h3>
        {jobs.length === 0 ? (
          <EmptyState icon={ArrowLeftRight} title="Chưa có job di chuyển" description="Tạo job ở form phía trên để di chuyển dữ liệu giữa các kho." compact />
        ) : (
          <ul className="mt-3 space-y-3">
            {jobs.map((job) => {
              const shown = activeJob?.id === job.id ? activeJob : job;
              const running = busy === `run:${job.id}`;
              return (
                <li key={job.id} className="rounded-lg border bg-background/50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">
                      {jobName(shown.sourceProviderId)} → {jobName(shown.destProviderId)}
                      <Badge variant="outline" className="ml-2">
                        {STATUS_LABEL[shown.status] ?? shown.status}
                      </Badge>
                      {shown.inMemory && (
                        <span className="ml-2 text-[11px] text-muted-foreground">(job tạm trong phiên — hãy chạy migration 0003 để lưu bền)</span>
                      )}
                    </p>
                    <span className="text-[11px] text-muted-foreground">{formatDateTime(shown.createdAt)}</span>
                  </div>
                  <div className="mt-2">
                    <JobProgress job={shown} compact />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(shown.status === "PLANNED" || shown.status === "PAUSED") && (
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => void resumeJob(shown)}>
                        <Play className="h-3.5 w-3.5" /> {shown.status === "PAUSED" ? "Chạy tiếp" : "Chạy"}
                      </Button>
                    )}
                    {(shown.status === "RUNNING" || (running && shown.status === "PLANNED")) && (
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void pauseJob(shown)}>
                        <Pause className="h-3.5 w-3.5" /> Tạm dừng
                      </Button>
                    )}
                    {shown.status !== "COMPLETED" && shown.status !== "COMPLETED_WITH_ERRORS" && shown.status !== "CANCELLED" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 text-destructive hover:text-destructive"
                        onClick={() => setCancelTarget(shown)}
                      >
                        <Ban className="h-3.5 w-3.5" /> Hủy job
                      </Button>
                    )}
                  </div>
                  {shown.errors.length > 0 && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-destructive">
                        {formatNumber(shown.errors.length)} lỗi — xem chi tiết
                      </summary>
                      <ul className="mt-1 max-h-32 overflow-y-auto font-mono text-[11px] text-destructive">
                        {shown.errors.slice(0, 50).map((e, i) => (
                          <li key={i} className="truncate" title={e}>{e}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={cancelTarget !== null}
        onOpenChange={(v) => !v && setCancelTarget(null)}
        title="Hủy job di chuyển này?"
        description="Các object đã copy/verify xong vẫn giữ nguyên trạng thái mới (không rollback). Object chưa tới lượt sẽ không được xử lý nữa."
        confirmLabel="Hủy job"
        destructive
        onConfirm={cancelJob}
      />
    </section>
  );
}

function JobProgress({ job, compact = false }: { job: StorageMigrationDto; compact?: boolean }) {
  const pct = job.totalBytes > 0 ? Math.min(100, (job.transferredBytes / job.totalBytes) * 100) : 0;
  const countPct = job.totalCount > 0 ? Math.min(100, (job.cursor / job.totalCount) * 100) : 0;
  return (
    <div className="space-y-1.5">
      {!compact && (
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium">
            {STATUS_LABEL[job.status] ?? job.status}
            {job.deleteSource ? " · sẽ xóa nguồn sau verify" : ""}
          </span>
          <span className="font-mono tabular-nums">
            {formatNumber(job.completedCount + job.failedCount)}/{formatNumber(job.totalCount)} files
          </span>
        </div>
      )}
      <Progress value={Math.max(pct, countPct)} className="h-2" aria-label="Tiến độ di chuyển" />
      <p className="text-[11px] text-muted-foreground">
        Đã chuyển {formatBytes(job.transferredBytes)}/{formatBytes(job.totalBytes)}
        {job.failedCount > 0 ? ` · Lỗi ${formatNumber(job.failedCount)}` : ""}
        {job.completedAt ? ` · Kết thúc ${formatDateTime(job.completedAt)}` : ""}
      </p>
    </div>
  );
}
