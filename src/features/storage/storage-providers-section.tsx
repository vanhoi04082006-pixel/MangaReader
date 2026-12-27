"use client";

// =============================================================
// Storage Manager — tong quan cac kho + danh sach provider +
// them/sua/xoa kho, test ket noi, dong bo, duyet objects, nhat ky.
// Moi so lieu deu tu API that (khong mock).
// =============================================================

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowDown,
  ArrowUp,
  Ban,
  CheckCircle2,
  Cloud,
  Database,
  FileImage,
  FolderOpen,
  HardDrive,
  Info,
  Loader2,
  Lock,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  ScanSearch,
  ScrollText,
  Server,
  Trash2,
  XCircle,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatCard } from "@/components/common/stat-card";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useStorageProviders, qk, toastMutationError } from "@/hooks/queries";
import { api, ApiClientError } from "@/lib/client/api";
import { formatBytes, formatDateTime, formatNumber } from "@/utils/format";
import type {
  StorageOverviewDto,
  StorageProviderDto,
  StorageProviderStatusDto,
  StorageProviderTypeDto,
} from "@/types";

const GIB = 1024 * 1024 * 1024;
const gbOf = (bytes: number) => Math.round((bytes / GIB) * 100) / 100;

const STATUS_META: Record<
  StorageProviderStatusDto,
  { label: string; className: string; icon: typeof CheckCircle2 }
> = {
  healthy: { label: "Hoạt động tốt", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400", icon: CheckCircle2 },
  unknown: { label: "Chưa kiểm tra", className: "border-zinc-500/30 bg-zinc-500/10 text-zinc-500", icon: Info },
  warning: { label: "Cảnh báo ≥70%", className: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400", icon: AlertTriangle },
  nearly_full: { label: "Sắp đầy ≥85%", className: "border-orange-500/30 bg-orange-500/10 text-orange-600 dark:text-orange-400", icon: AlertTriangle },
  full: { label: "Đã đầy", className: "border-destructive/30 bg-destructive/10 text-destructive", icon: XCircle },
  error: { label: "Lỗi kết nối", className: "border-destructive/30 bg-destructive/10 text-destructive", icon: XCircle },
  disabled: { label: "Đã tắt", className: "border-zinc-500/30 bg-zinc-500/10 text-zinc-500", icon: Ban },
  read_only: { label: "Chỉ đọc", className: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400", icon: Lock },
  synchronizing: { label: "Đang đồng bộ", className: "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400", icon: RefreshCw },
};

const PROVIDER_TYPE_LABEL: Record<StorageProviderTypeDto, string> = {
  "cloudflare-r2": "Cloudflare R2",
  "backblaze-b2": "Backblaze B2",
  "amazon-s3": "Amazon S3",
  "s3-compatible": "S3-compatible",
};

const STRATEGY_OPTIONS = [
  { value: "priority-fill", label: "Priority Fill — đổ đầy kho ưu tiên trước" },
  { value: "round-robin", label: "Round Robin — luân phiên các kho" },
  { value: "least-used", label: "Least Used — kho dùng ít % nhất" },
  { value: "max-available", label: "Maximum Available — kho còn trống nhiều nhất" },
  { value: "manual", label: "Manual — upload chỉ định kho cụ thể" },
];

function ProviderIcon({ type }: { type: StorageProviderTypeDto }) {
  const cls = "h-5 w-5";
  if (type === "cloudflare-r2") return <Cloud className={cls} />;
  if (type === "backblaze-b2") return <Database className={cls} />;
  if (type === "amazon-s3") return <Server className={cls} />;
  return <HardDrive className={cls} />;
}

// ---------------------------------------------------------------
// Form them/sua kho
// ---------------------------------------------------------------

interface FormState {
  name: string;
  providerType: StorageProviderTypeDto;
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  freeQuotaGb: string;
  quotaGb: string;
  thresholdGb: string;
  priority: string;
  enabled: boolean;
  readOnly: boolean;
}

function ProviderFormDialog({
  open,
  onOpenChange,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial: StorageProviderDto | null;
  onSaved: () => void;
}) {
  const isEdit = Boolean(initial);
  const envManaged = Boolean(initial?.envManaged);
  const [form, setForm] = useState<FormState | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTestResult(null);
    if (initial) {
      setForm({
        name: initial.name,
        providerType: initial.providerType,
        bucket: initial.bucket,
        endpoint: initial.endpoint,
        region: initial.region,
        accessKeyId: "",
        secretAccessKey: "",
        freeQuotaGb: String(gbOf(initial.freeQuotaBytes)),
        quotaGb: String(gbOf(initial.quotaBytes)),
        thresholdGb: String(gbOf(initial.thresholdBytes)),
        priority: String(initial.priority),
        enabled: initial.enabled,
        readOnly: initial.readOnly,
      });
    } else {
      setForm({
        name: "",
        providerType: "backblaze-b2",
        bucket: "",
        endpoint: "https://s3.us-east-005.backblazeb2.com",
        region: "us-east-005",
        accessKeyId: "",
        secretAccessKey: "",
        freeQuotaGb: "10",
        quotaGb: "10",
        thresholdGb: "9.5",
        priority: "100",
        enabled: true,
        readOnly: false,
      });
    }
  }, [open, initial]);

  if (!form) return null;
  const set = (patch: Partial<FormState>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const num = (v: string) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : NaN;
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      if (isEdit && initial) {
        const overrides: Record<string, unknown> = {};
        if (form.accessKeyId || form.secretAccessKey) {
          overrides.accessKeyId = form.accessKeyId;
          overrides.secretAccessKey = form.secretAccessKey;
        }
        if (form.endpoint !== initial.endpoint) overrides.endpoint = form.endpoint;
        if (form.bucket !== initial.bucket) overrides.bucket = form.bucket;
        await api.post(`/api/storage/providers/${initial.id}/test-connection`, overrides);
      } else {
        await api.post("/api/storage/providers/test-connection", {
          providerType: form.providerType,
          bucket: form.bucket,
          endpoint: form.endpoint,
          region: form.region || undefined,
          accessKeyId: form.accessKeyId,
          secretAccessKey: form.secretAccessKey,
        });
      }
      setTestResult("Kết nối thành công — bucket truy cập được.");
      toast.success("Kết nối thành công.");
    } catch (err) {
      setTestResult(err instanceof ApiClientError ? err.message : "Test kết nối thất bại.");
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    const freeQuotaGb = num(form.freeQuotaGb);
    const quotaGb = num(form.quotaGb);
    const thresholdGb = num(form.thresholdGb);
    const priority = Math.floor(num(form.priority));
    if (![freeQuotaGb, quotaGb, thresholdGb].every((n) => Number.isFinite(n))) {
      toast.error("Hạn mức/ngưỡng phải là số lớn hơn 0.");
      return;
    }
    if (thresholdGb > quotaGb) {
      toast.error("Ngưỡng ngừng upload phải nhỏ hơn hoặc bằng hạn mức cấu hình.");
      return;
    }
    if (!Number.isFinite(priority)) {
      toast.error("Priority phải là số nguyên ≥ 1.");
      return;
    }
    setSaving(true);
    try {
      if (isEdit && initial) {
        await api.patch(`/api/storage/providers/${initial.id}`, {
          name: form.name,
          priority,
          enabled: form.enabled,
          readOnly: form.readOnly,
          freeQuotaGb,
          quotaGb,
          thresholdGb,
          ...(envManaged
            ? {}
            : {
                bucket: form.bucket,
                endpoint: form.endpoint,
                region: form.region || null,
                ...(form.accessKeyId && form.secretAccessKey
                  ? { accessKeyId: form.accessKeyId, secretAccessKey: form.secretAccessKey }
                  : {}),
              }),
        });
        toast.success("Đã cập nhật kho lưu trữ.");
      } else {
        await api.post("/api/storage/providers", {
          name: form.name,
          providerType: form.providerType,
          bucket: form.bucket,
          endpoint: form.endpoint,
          region: form.region || undefined,
          accessKeyId: form.accessKeyId,
          secretAccessKey: form.secretAccessKey,
          freeQuotaGb,
          quotaGb,
          thresholdGb,
          priority,
          enabled: form.enabled,
          readOnly: form.readOnly,
        });
        toast.success("Đã thêm kho lưu trữ mới.");
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toastMutationError(err, "Lưu kho thất bại.");
    } finally {
      setSaving(false);
    }
  };

  const credsLocked = envManaged;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Sửa kho: ${initial?.name}` : "Thêm kho lưu trữ"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Credentials để trống sẽ giữ nguyên. Secret được mã hóa phía server và không bao giờ hiển thị đầy đủ."
              : "Kiểm tra kết nối trước khi lưu. Secret được mã hóa (AES-256-GCM) phía server."}
          </DialogDescription>
        </DialogHeader>

        {envManaged && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            Kho này đang được quản lý qua biến môi trường (.env). Bucket/endpoint/credentials sửa trong .env;
            ngưỡng dung lượng, priority và trạng thái bật/tắt sửa được ngay tại đây.
          </p>
        )}

        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sp-name">Tên kho</Label>
              <Input id="sp-name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="VD: Backblaze B2 — kho dự phòng" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-type">Loại provider</Label>
              <Select
                value={form.providerType}
                onValueChange={(v) => set({ providerType: v as StorageProviderTypeDto })}
                disabled={isEdit}
              >
                <SelectTrigger id="sp-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(PROVIDER_TYPE_LABEL) as StorageProviderTypeDto[]).map((t) => (
                    <SelectItem key={t} value={t}>
                      {PROVIDER_TYPE_LABEL[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sp-bucket">Bucket</Label>
              <Input id="sp-bucket" value={form.bucket} disabled={credsLocked} onChange={(e) => set({ bucket: e.target.value })} placeholder="mangareader-storage-02" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-region">Region</Label>
              <Input id="sp-region" value={form.region} disabled={credsLocked} onChange={(e) => set({ region: e.target.value })} placeholder="us-east-005" />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sp-endpoint">Endpoint (S3 API)</Label>
            <Input id="sp-endpoint" value={form.endpoint} disabled={credsLocked} onChange={(e) => set({ endpoint: e.target.value })} placeholder="https://s3.us-east-005.backblazeb2.com" />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sp-key">Access Key ID</Label>
              <Input
                id="sp-key"
                type="password"
                autoComplete="new-password"
                value={form.accessKeyId}
                disabled={credsLocked}
                onChange={(e) => set({ accessKeyId: e.target.value })}
                placeholder={isEdit ? (initial?.accessKeyMasked ? `Hiện tại ${initial.accessKeyMasked} — để trống nếu không đổi` : "Để trống nếu không đổi") : "Access Key ID"}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-secret">Secret Access Key</Label>
              <Input
                id="sp-secret"
                type="password"
                autoComplete="new-password"
                value={form.secretAccessKey}
                disabled={credsLocked}
                onChange={(e) => set({ secretAccessKey: e.target.value })}
                placeholder={isEdit ? "Để trống nếu không đổi" : "Secret Access Key"}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sp-free">Free tier (GB)</Label>
              <Input id="sp-free" type="number" min="0" step="0.5" value={form.freeQuotaGb} onChange={(e) => set({ freeQuotaGb: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-quota">Hạn mức (GB)</Label>
              <Input id="sp-quota" type="number" min="0" step="0.5" value={form.quotaGb} onChange={(e) => set({ quotaGb: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-threshold">Ngưỡng dừng (GB)</Label>
              <Input id="sp-threshold" type="number" min="0" step="0.5" value={form.thresholdGb} onChange={(e) => set({ thresholdGb: e.target.value })} />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Ngưỡng dừng là giới hạn phía ứng dụng: upload mới sẽ chuyển sang kho kế tiếp khi đạt ngưỡng này.
            Đây là kiểm soát phía app — không đảm bảo tuyệt đối không phát sinh chi phí từ nhà cung cấp.
          </p>

          <div className="space-y-1.5">
            <Label htmlFor="sp-priority">Priority (số càng nhỏ càng ưu tiên)</Label>
            <Input id="sp-priority" type="number" min="1" step="1" value={form.priority} onChange={(e) => set({ priority: e.target.value })} />
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={form.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label="Bật kho" />
              Đang bật
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={form.readOnly} onCheckedChange={(v) => set({ readOnly: v })} aria-label="Chỉ đọc" />
              Chỉ đọc (không nhận upload mới)
            </label>
          </div>

          {testResult && (
            <p className="rounded-lg border bg-background/60 px-3 py-2 text-xs" role="status">
              {testResult}
            </p>
          )}
        </div>

        <DialogFooter className="flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void handleTest()} disabled={testing || saving} className="gap-2">
            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
            Kiểm tra kết nối
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={saving || testing}>
            {saving ? "Đang lưu..." : isEdit ? "Lưu thay đổi" : "Thêm kho"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------
// Duyet objects + Nhat ky
// ---------------------------------------------------------------

interface BrowseItem {
  objectKey: string;
  kind: string;
  status: string;
  fileName: string | null;
  fileSize: number;
  mimeType: string | null;
  createdAt: string;
}

function BrowseObjectsDialog({
  provider,
  onClose,
}: {
  provider: StorageProviderDto | null;
  onClose: () => void;
}) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("all");
  const [items, setItems] = useState<BrowseItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!provider) return;
    setPage(1);
  }, [provider]);

  useEffect(() => {
    if (!provider) return;
    let cancelled = false;
    setLoading(true);
    const q = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (status && status !== "all") q.set("status", status);
    api
      .get<{ items: BrowseItem[]; total: number }>(`/api/storage/providers/${provider.id}/objects?${q.toString()}`)
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => {
        if (!cancelled) toastMutationError(err, "Đọc danh sách objects thất bại.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [provider, page, status]);

  const totalPages = Math.max(1, Math.ceil(total / 20));

  return (
    <Dialog open={provider !== null} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Objects trong kho {provider?.name}</DialogTitle>
          <DialogDescription>
            Đọc từ metadata trong database (không quét bucket để tiết kiệm request).
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-44" aria-label="Lọc theo trạng thái">
              <SelectValue placeholder="Mọi trạng thái" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Mọi trạng thái</SelectItem>
              <SelectItem value="CONFIRMED">Đã xác nhận</SelectItem>
              <SelectItem value="PENDING">Chờ upload</SelectItem>
              <SelectItem value="DELETE_PENDING">Chờ xóa</SelectItem>
            </SelectContent>
          </Select>
          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 rounded-lg" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <EmptyState icon={FileImage} title="Không có object nào" description="Chưa có file nào thuộc kho này với bộ lọc hiện tại." compact />
          ) : (
            <ul className="divide-y rounded-lg border">
              {items.map((it) => (
                <li key={it.objectKey} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs" title={it.objectKey}>{it.objectKey}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {it.kind} · {it.status} · {formatDateTime(it.createdAt)}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-xs tabular-nums">{formatBytes(it.fileSize)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Trang {page}/{totalPages} · {formatNumber(total)} objects</span>
            <span className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>Trước</Button>
              <Button size="sm" variant="outline" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>Tiếp</Button>
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface OpLogItem {
  id: string;
  type: string;
  status: string;
  totalCount: number;
  completedCount: number;
  failedCount: number;
  totalBytes: number;
  createdAt: string;
  errorDetails: string | null;
}

function LogsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [items, setItems] = useState<OpLogItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    api
      .get<{ items: OpLogItem[] }>("/api/storage/operations?limit=30")
      .then((res) => {
        if (!cancelled) setItems(res.items);
      })
      .catch((err) => {
        if (!cancelled) toastMutationError(err, "Đọc nhật ký thất bại.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nhật ký thao tác lưu trữ</DialogTitle>
          <DialogDescription>Các lần đồng bộ dung lượng, di chuyển dữ liệu gần đây.</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-10 rounded-lg" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={ScrollText} title="Chưa có nhật ký" description="Chạy Đồng bộ hoặc Di chuyển để thấy nhật ký tại đây." compact />
        ) : (
          <ul className="divide-y rounded-lg border">
            {items.map((op) => (
              <li key={op.id} className="px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {op.type} <span className="text-muted-foreground">· {op.status}</span>
                  </p>
                  <span className="text-[11px] text-muted-foreground">{formatDateTime(op.createdAt)}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Hoàn thành {formatNumber(op.completedCount)}/{formatNumber(op.totalCount)} · {formatBytes(op.totalBytes)}
                  {op.failedCount > 0 ? ` · Lỗi ${formatNumber(op.failedCount)}` : ""}
                </p>
                {op.errorDetails && (
                  <p className="mt-1 truncate font-mono text-[11px] text-destructive" title={op.errorDetails}>
                    {op.errorDetails}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------
// Section chinh
// ---------------------------------------------------------------

export function StorageProvidersSection({
  onMigrateFrom,
}: {
  onMigrateFrom?: (providerId: string) => void;
}) {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useStorageProviders();
  const [formOpen, setFormOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<StorageProviderDto | null>(null);
  const [browseTarget, setBrowseTarget] = useState<StorageProviderDto | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<StorageProviderDto | null>(null);
  const [scanTarget, setScanTarget] = useState<StorageProviderDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: qk.storageProviders });
    void qc.invalidateQueries({ queryKey: qk.storageStats });
  };

  const patchProvider = async (p: StorageProviderDto, patch: Record<string, unknown>, msg: string) => {
    setBusy(`patch:${p.id}`);
    try {
      await api.patch(`/api/storage/providers/${p.id}`, patch);
      toast.success(msg);
      invalidate();
    } catch (err) {
      toastMutationError(err, "Thao tác thất bại.");
    } finally {
      setBusy(null);
    }
  };

  const testProvider = async (p: StorageProviderDto) => {
    setBusy(`test:${p.id}`);
    try {
      await api.post(`/api/storage/providers/${p.id}/test-connection`, {});
      toast.success(`Kho "${p.name}" kết nối tốt.`);
      invalidate();
    } catch (err) {
      toastMutationError(err, `Kho "${p.name}" kiểm tra thất bại.`);
    } finally {
      setBusy(null);
    }
  };

  const syncProvider = async (p: StorageProviderDto, scanBucket: boolean) => {
    setBusy(`sync:${p.id}`);
    try {
      const res = await api.post<{ managedBytes: number; bucketBytes: number | null }>(
        `/api/storage/providers/${p.id}/sync`,
        { scanBucket }
      );
      toast.success(
        scanBucket && res.bucketBytes !== null
          ? `Đã đồng bộ — trên bucket thực tế ${formatBytes(res.bucketBytes)} (quản lý bởi app: ${formatBytes(res.managedBytes)}).`
          : `Đã đồng bộ dung lượng từ database: ${formatBytes(res.managedBytes)}.`
      );
      invalidate();
    } catch (err) {
      toastMutationError(err, "Đồng bộ thất bại.");
    } finally {
      setBusy(null);
    }
  };

  const changeStrategy = async (strategy: string) => {
    try {
      await api.patch("/api/storage/settings", { strategy });
      toast.success("Đã đổi chiến lược phân phối.");
      invalidate();
    } catch (err) {
      toastMutationError(err, "Đổi chiến lược thất bại.");
    }
  };

  const removeProvider = async () => {
    if (!removeTarget) return;
    await api.del(`/api/storage/providers/${removeTarget.id}`);
    toast.success("Đã xóa cấu hình kho.");
    invalidate();
  };

  const summary = data?.summary;
  const overage = summary
    ? Math.max(0, summary.totalUsedBytes - summary.totalFreeQuotaBytes)
    : 0;

  return (
    <section aria-label="Quản lý kho lưu trữ" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-full sm:basis-auto">
          <h2 className="text-lg font-bold">Kho lưu trữ (Multi-Storage)</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Nhiều kho R2/B2/S3 — upload mới tự động đổ vào kho ưu tiên còn trống, đầy thì chuyển kho kế tiếp.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:ml-auto">
          <Select value={data?.strategy ?? "priority-fill"} onValueChange={(v) => void changeStrategy(v)}>
            <SelectTrigger className="w-full sm:w-52" aria-label="Chiến lược phân phối">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STRATEGY_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            className="gap-2"
            onClick={() => {
              setEditTarget(null);
              setFormOpen(true);
            }}
          >
            <Plus className="h-4 w-4" /> Thêm kho
          </Button>
        </div>
      </div>

      {data && !data.dbMode && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
          <span>
            Đang chạy ở chế độ tạm <strong>env fallback</strong>: danh sách kho lấy từ R2_*/B2_* trong .env và
            toàn bộ ảnh cũ vẫn đọc bình thường. Để thêm/sửa/xóa kho ngay trên giao diện này, hãy chạy migration{" "}
            <code className="font-mono">supabase/migrations/0003_multi_storage.sql</code> trên Supabase
            (SQL Editor → Run) — dữ liệu hiện tại không bị ảnh hưởng.
          </span>
        </p>
      )}

      {isError ? (
        <ErrorState
          message={(error as Error)?.message ?? "Không tải được danh sách kho lưu trữ."}
          onRetry={() => void refetch()}
        />
      ) : isLoading || !data ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : (
        <>
          {/* Mobile: 1 cot de nhan de doc (the 2 cot ep chu xuong 4 dong) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
            <StatCard
              icon={HardDrive}
              label="Tổng kho lưu trữ"
              value={formatNumber(summary?.totalProviders ?? 0)}
              sub={`${formatNumber(summary?.activeProviders ?? 0)} đang hoạt động`}
            />
            <StatCard
              icon={Database}
              label="Đã sử dụng"
              value={formatBytes(summary?.totalUsedBytes ?? 0)}
              sub={`Ngưỡng cho phép ${formatBytes(summary?.totalThresholdBytes ?? 0, { decimals: 0 })}`}
              accent="amber"
            />
            <StatCard
              icon={Cloud}
              label="Hạn mức miễn phí tổng"
              value={formatBytes(summary?.totalFreeQuotaBytes ?? 0, { decimals: 0 })}
              sub={`Còn khả dụng ${formatBytes(summary?.totalAvailableBytes ?? 0)}`}
              accent="emerald"
            />
            <StatCard
              icon={FileImage}
              label="Tổng số objects"
              value={formatNumber(summary?.totalObjects ?? 0)}
              sub={
                overage > 0
                  ? `Vượt free tier ~${formatBytes(overage)} — có thể phát sinh phí`
                  : "Chưa vượt hạn mức miễn phí theo dung lượng quản lý"
              }
              accent="violet"
            />
          </div>

          {(summary?.nearlyFullProviders ?? 0) + (summary?.fullProviders ?? 0) > 0 && (
            <p className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {summary?.fullProviders ?? 0} kho đã đầy ngưỡng, {summary?.nearlyFullProviders ?? 0} kho sắp đầy.
              Upload mới sẽ tự động chuyển sang kho kế tiếp còn trống.
            </p>
          )}

          {data.providers.length === 0 ? (
            <EmptyState
              icon={HardDrive}
              title="Chưa cấu hình kho lưu trữ"
              description="Thêm kho Cloudflare R2 / Backblaze B2 / S3 đầu tiên để bắt đầu lưu ảnh."
              compact
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {data.providers.map((p) => {
                const meta = STATUS_META[p.status];
                const StatusIcon = meta.icon;
                const thresholdPct =
                  p.thresholdBytes > 0
                    ? Math.min(100, ((p.usedBytes + p.reservedBytes) / p.thresholdBytes) * 100)
                    : 0;
                const barColor =
                  p.status === "full" || p.status === "error"
                    ? "bg-destructive"
                    : thresholdPct >= 85
                      ? "bg-orange-500"
                      : thresholdPct >= 70
                        ? "bg-amber-500"
                        : "bg-primary";
                const isBusy = busy?.endsWith(`:${p.id}`) ?? false;
                return (
                  <article key={p.id} className="min-w-0 rounded-xl border bg-card p-4" aria-label={p.name}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <ProviderIcon type={p.providerType} />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{p.name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {PROVIDER_TYPE_LABEL[p.providerType]} · bucket{" "}
                            <span className="font-mono">{p.bucket}</span>
                            {p.region ? ` · ${p.region}` : ""}
                          </p>
                        </div>
                      </div>
                      <Badge variant="outline" className={meta.className}>
                        <StatusIcon className={`mr-1 h-3.5 w-3.5 ${p.status === "synchronizing" ? "animate-spin" : ""}`} />
                        {meta.label}
                      </Badge>
                    </div>

                    <div className="mt-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
                        <span className="text-muted-foreground">
                          Đã dùng <span className="font-mono font-semibold text-foreground">{formatBytes(p.usedBytes)}</span>
                          {p.reservedBytes > 0 && (
                            <span className="text-muted-foreground"> + giữ chỗ {formatBytes(p.reservedBytes)}</span>
                          )}
                        </span>
                        <span className="font-mono tabular-nums">
                          {thresholdPct.toFixed(1).replace(".", ",")}% / ngưỡng {formatBytes(p.thresholdBytes, { decimals: 0 })}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(thresholdPct)} aria-valuemin={0} aria-valuemax={100} aria-label={`Dung lượng kho ${p.name}`}>
                        <div className={`h-full rounded-full ${barColor} transition-[width]`} style={{ width: `${Math.max(thresholdPct, p.usedBytes > 0 ? 1.5 : 0)}%` }} />
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Hạn mức cấu hình {formatBytes(p.quotaBytes, { decimals: 0 })} (free tier {formatBytes(p.freeQuotaBytes, { decimals: 0 })}) · Còn khả dụng {formatBytes(p.availableBytes)}
                      </p>
                    </div>

                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
                      <div>
                        <dt className="text-muted-foreground">Objects</dt>
                        <dd className="font-mono font-medium tabular-nums">{formatNumber(p.objectCount)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Ưu tiên</dt>
                        <dd className="flex items-center gap-1">
                          <button
                            type="button"
                            className="rounded border px-1 py-0.5 hover:bg-accent disabled:opacity-40"
                            aria-label={`Tăng ưu tiên kho ${p.name}`}
                            disabled={isBusy || p.priority <= 1}
                            onClick={() => void patchProvider(p, { priority: Math.max(1, p.priority - 1) }, "Đã tăng độ ưu tiên.")}
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <span className="font-mono font-medium tabular-nums">{p.priority}</span>
                          <button
                            type="button"
                            className="rounded border px-1 py-0.5 hover:bg-accent disabled:opacity-40"
                            aria-label={`Giảm ưu tiên kho ${p.name}`}
                            disabled={isBusy}
                            onClick={() => void patchProvider(p, { priority: p.priority + 1 }, "Đã giảm độ ưu tiên.")}
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Kiểm tra gần nhất</dt>
                        <dd className="font-medium">{p.lastHealthCheckAt ? formatDateTime(p.lastHealthCheckAt) : "Chưa kiểm tra"}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Đồng bộ gần nhất</dt>
                        <dd className="font-medium">{p.lastSyncAt ? formatDateTime(p.lastSyncAt) : "Chưa đồng bộ"}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Access Key</dt>
                        <dd className="font-mono font-medium">{p.accessKeyMasked ?? (p.hasCredentials ? "đã cấu hình" : "chưa cấu hình")}</dd>
                      </div>
                      {p.bucketBytes !== null && (
                        <div>
                          <dt className="text-muted-foreground">Trên bucket (đã quét)</dt>
                          <dd className="font-mono font-medium tabular-nums">
                            {formatBytes(p.bucketBytes)}
                            {p.bucketObjectCount !== null ? ` · ${formatNumber(p.bucketObjectCount)} files` : ""}
                          </dd>
                        </div>
                      )}
                    </dl>

                    <div className="mt-3 flex flex-wrap gap-5 border-t pt-3">
                      <label className="flex items-center gap-2 text-xs">
                        <Switch
                          checked={p.enabled}
                          disabled={isBusy}
                          onCheckedChange={(v) => void patchProvider(p, { enabled: v }, v ? "Đã bật kho." : "Đã tắt kho — không nhận upload mới.")}
                          aria-label={`Bật/tắt kho ${p.name}`}
                        />
                        Đang bật
                      </label>
                      <label className="flex items-center gap-2 text-xs">
                        <Switch
                          checked={p.readOnly}
                          disabled={isBusy}
                          onCheckedChange={(v) => void patchProvider(p, { readOnly: v }, v ? "Kho đã chuyển sang chỉ-đọc." : "Kho đã cho ghi trở lại.")}
                          aria-label={`Chỉ đọc kho ${p.name}`}
                        />
                        Chỉ đọc
                      </label>
                      {p.envManaged && (
                        <span className="text-[11px] text-muted-foreground">Quản lý qua .env</span>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={isBusy} onClick={() => void testProvider(p)}>
                        <PlugZap className="h-3.5 w-3.5" /> Kiểm tra kết nối
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={isBusy} onClick={() => void syncProvider(p, false)}>
                        <RefreshCw className="h-3.5 w-3.5" /> Đồng bộ
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={isBusy} onClick={() => setScanTarget(p)}>
                        <ScanSearch className="h-3.5 w-3.5" /> Quét bucket
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setBrowseTarget(p)}>
                        <FolderOpen className="h-3.5 w-3.5" /> Duyệt objects
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setLogsOpen(true)}>
                        <ScrollText className="h-3.5 w-3.5" /> Nhật ký
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() => onMigrateFrom?.(p.id)}
                        title="Đi chuyển dữ liệu từ kho này sang kho khác"
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5" /> Di chuyển từ kho này
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() => {
                          setEditTarget(p);
                          setFormOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" /> Sửa / ngưỡng
                      </Button>
                      {!p.envManaged && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5 text-destructive hover:text-destructive"
                          disabled={isBusy}
                          onClick={() => setRemoveTarget(p)}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Xóa cấu hình
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      <ProviderFormDialog
        open={formOpen}
        onOpenChange={(v) => {
          setFormOpen(v);
          if (!v) setEditTarget(null);
        }}
        initial={editTarget}
        onSaved={invalidate}
      />
      <BrowseObjectsDialog provider={browseTarget} onClose={() => setBrowseTarget(null)} />
      <LogsDialog open={logsOpen} onClose={() => setLogsOpen(false)} />

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(v) => !v && setRemoveTarget(null)}
        title={`Xóa cấu hình kho "${removeTarget?.name}"?`}
        description="Thao tác này chỉ xóa cấu hình kho (không xóa dữ liệu trên bucket). Nếu kho còn chứa dữ liệu đang được sử dụng, hệ thống sẽ từ chối xóa — hãy di chuyển dữ liệu sang kho khác trước."
        confirmLabel="Xóa cấu hình"
        destructive
        onConfirm={removeProvider}
      />
      <ConfirmDialog
        open={scanTarget !== null}
        onOpenChange={(v) => !v && setScanTarget(null)}
        title="Quét toàn bộ bucket?"
        description={`Quét toàn bộ objects trên bucket "${scanTarget?.bucket ?? ""}" để đối chiếu dung lượng thực tế. Thao tác này tốn nhiều request tới nhà cung cấp và chỉ nên chạy tay khi cần kiểm tra, không chạy tự động.`}
        confirmLabel="Quét bucket"
        onConfirm={async () => {
          if (scanTarget) await syncProvider(scanTarget, true);
        }}
      />
    </section>
  );
}

export type { StorageOverviewDto };
