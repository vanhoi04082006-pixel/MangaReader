"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Database,
  Globe,
  HardDrive,
  Server,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client/api";
import { useDashboard } from "@/hooks/queries";
import { formatBytes, formatNumber } from "@/utils/format";
import { toast } from "sonner";

// =============================================================
// Cài đặt hệ thống — admin.
// Trạng thái DB/R2 thật (từ /api/health/ready), quota, phiên bản.
// =============================================================

interface HealthInfo {
  status: string;
  provider: string;
  checks: { database: boolean; r2: boolean; r2Bucket: string };
}

function StatusDot({ ok, loading }: { ok: boolean | undefined; loading?: boolean }) {
  if (loading) return <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-muted-foreground/50" aria-hidden />;
  return (
    <span
      className={ok ? "inline-block h-2 w-2 rounded-full bg-emerald-500" : "inline-block h-2 w-2 rounded-full bg-destructive"}
      aria-hidden
    />
  );
}

export function AdminSettingsView() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const { data: dashboard } = useDashboard();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setHealthLoading(true);
    void (async () => {
      try {
        const h = await api.get<HealthInfo>("/api/health/ready");
        if (!cancelled) setHealth(h);
      } catch {
        if (!cancelled) setHealth(null);
      } finally {
        if (!cancelled) setHealthLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Cài đặt hệ thống</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Trạng thái hệ thống và thông tin phiên bản
        </p>
      </div>

      {/* Trạng thái hệ thống */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Trạng thái hệ thống">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-bold">
          <Server className="h-4 w-4 text-primary" aria-hidden />
          Trạng thái hệ thống
        </h2>
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-muted-foreground">
              <Database className="h-4 w-4" aria-hidden />
              Database
            </span>
            <span className="flex items-center gap-2 font-medium">
              <StatusDot ok={health?.checks.database} loading={healthLoading} />
              {health ? (health.checks.database ? "Hoạt động" : "Mất kết nối") : "Đang kiểm tra…"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-muted-foreground">
              <HardDrive className="h-4 w-4" aria-hidden />
              Cloudflare R2
            </span>
            <span className="flex items-center gap-2 font-medium">
              <StatusDot ok={health?.checks.r2} loading={healthLoading} />
              {health ? (health.checks.r2 ? `Đã kết nối (${health.checks.r2Bucket})` : "Mất kết nối") : "Đang kiểm tra…"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-muted-foreground">
              <Globe className="h-4 w-4" aria-hidden />
              Dung lượng đã dùng
            </span>
            <span className="font-medium">{dashboard ? formatBytes(dashboard.storageUsedBytes) : "—"}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-muted-foreground">
              <Globe className="h-4 w-4" aria-hidden />
              Hạn mức
            </span>
            <span className="font-medium">
              {dashboard ? formatBytes(dashboard.storageQuotaBytes, { decimals: 0 }) : "—"}
            </span>
          </div>
        </div>
      </section>

      {/* Thông tin phiên bản */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Thông tin phiên bản">
        <h2 className="mb-3 text-sm font-bold">Về ứng dụng</h2>
        <div className="space-y-1.5 text-sm text-muted-foreground">
          <p>
            <span className="font-semibold text-foreground">Tsundoku</span> — Thư viện truyện tranh cá nhân
          </p>
          <p>Next.js 16 · React 19 · Cloudflare R2 · Supabase Auth</p>
          <p className="flex items-center gap-1.5">
            Phiên bản 2.0.0
            <button
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors hover:bg-accent"
              onClick={() => {
                void navigator.clipboard.writeText("2.0.0");
                setCopied(true);
                toast.success("Đã copy");
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
            </button>
          </p>
          <p>
            Tổng quan: {dashboard ? `${formatNumber(dashboard.mangaCount)} truyện · ${formatNumber(dashboard.chapterCount)} chương · ${formatNumber(dashboard.pageCount)} trang` : "—"}
          </p>
        </div>
      </section>

      {healthLoading ? <Skeleton className="h-2 w-full" /> : null}
    </div>
  );
}
