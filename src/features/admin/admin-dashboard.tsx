"use client";

import {
  BookOpen,
  FileImage,
  HardDrive,
  Layers,
  Plus,
  ScanSearch,
  Upload,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard, QuotaBar } from "@/components/common/stat-card";
import { ErrorState } from "@/components/common/states";
import { useDashboard } from "@/hooks/queries";
import { formatBytes, formatNumber, formatRelativeTime } from "@/utils/format";

/**
 * Dashboard quản trị — số liệu thật + quick actions + hoạt động gần đây.
 */
export function AdminDashboardView() {
  const { data, isLoading, error, refetch } = useDashboard();

  if (error) {
    return (
      <ErrorState
        message="Không tải được dữ liệu tổng quan. Kiểm tra kết nối rồi thử lại."
        onRetry={() => void refetch()}
      />
    );
  }

  const quickActions = [
    {
      label: "Thêm truyện",
      description: "Tạo truyện mới hoặc upload chương",
      icon: Plus,
      href: "/admin/upload",
    },
    {
      label: "Nhập hàng loạt",
      description: "Nhập nhiều truyện từ thư mục",
      icon: Upload,
      href: "/admin/upload",
    },
    {
      label: "Kiểm tra lưu trữ",
      description: "Quét orphan trên R2",
      icon: ScanSearch,
      href: "/admin/storage",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Dashboard</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">Tổng quan hệ thống và nội dung</p>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : data ? (
        <>
          {/* Stats thật từ /api/dashboard */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard
              icon={BookOpen}
              label="Truyện"
              value={formatNumber(data.mangaCount)}
              sub={`${formatNumber(data.favoriteCount)} yêu thích · ${formatNumber(data.genreCount)} thể loại`}
            />
            <StatCard
              icon={Layers}
              label="Chương"
              value={formatNumber(data.chapterCount)}
              accent="violet"
            />
            <StatCard
              icon={FileImage}
              label="Trang truyện"
              value={formatNumber(data.pageCount)}
              accent="emerald"
            />
            <StatCard
              icon={HardDrive}
              label="Dung lượng R2"
              value={formatBytes(data.storageUsedBytes)}
              sub={`Hạn mức ${formatBytes(data.storageQuotaBytes, { decimals: 0 })}`}
              accent="amber"
            />
          </div>

          <a href="#/admin/storage" className="block rounded-xl border bg-card p-5 transition-colors hover:border-primary/40">
            <QuotaBar usedBytes={data.storageUsedBytes} quotaBytes={data.storageQuotaBytes} />
          </a>
        </>
      ) : null}

      {/* Quick actions */}
      <section aria-label="Thao tác nhanh">
        <h2 className="mb-3 text-lg font-bold tracking-tight">Thao tác nhanh</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {quickActions.map((action) => (
            <a
              key={action.label}
              href={`#${action.href}`}
              className="press-feedback group flex items-center gap-3.5 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <action.icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{action.label}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {action.description}
                </span>
              </span>
            </a>
          ))}
        </div>
      </section>

      {/* Hoạt động upload gần đây — dữ liệu thật */}
      <section aria-label="Hoạt động upload gần đây">
        <h2 className="mb-3 text-lg font-bold tracking-tight">Hoạt động upload gần đây</h2>
        {isLoading ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : data && data.recentUploads.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            Chưa có hoạt động upload nào.
          </p>
        ) : data ? (
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {data.recentUploads.map((u) => (
              <li key={u.id} className="flex items-center gap-3 px-4 py-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                  <FileImage className="h-4 w-4 text-primary" aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {u.mangaTitle ?? "—"} · Chương {u.chapterNumber ?? "—"}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{u.fileName}</p>
                </div>
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                  {formatBytes(u.fileSize)}
                </span>
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
                  {formatRelativeTime(u.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <p className="text-center text-xs text-muted-foreground">
        Mọi số liệu đều lấy trực tiếp từ API — không có dữ liệu giả.
      </p>
    </div>
  );
}
