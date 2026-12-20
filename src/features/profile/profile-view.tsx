"use client";

import { useState } from "react";
import { useTheme } from "next-themes";
import { useQuery } from "@tanstack/react-query";
import {
  Bell,
  BookOpenText,
  ChevronRight,
  LogOut,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/auth-store";
import { useReaderStore } from "@/store/reader-store";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/utils";

// =============================================================
// Cá nhân — của Reader App Shell.
// Tài khoản, giao diện, cài đặt đọc mặc định, lối vào khu vực quản trị.
// =============================================================

type ThemeChoice = "light" | "dark" | "system";

function ThemePicker() {
  const { theme, setTheme } = useTheme();
  const current = (theme ?? "dark") as ThemeChoice;

  const options: Array<{ value: ThemeChoice; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { value: "light", label: "Sáng", icon: Sun },
    { value: "dark", label: "Tối", icon: Moon },
    { value: "system", label: "Hệ thống", icon: Monitor },
  ];

  return (
    <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-muted p-1" role="radiogroup" aria-label="Chủ đề giao diện">
      {options.map((opt) => {
        const active = current === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setTheme(opt.value)}
            className={cn(
              "flex flex-col items-center gap-1 rounded-lg px-2 py-2.5 text-xs font-medium transition-colors",
              active
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <opt.icon className="h-4 w-4" aria-hidden />
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface SettingRowProps {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  description?: string;
  onClick?: () => void;
  right?: React.ReactNode;
  danger?: boolean;
  as?: "button" | "a";
  href?: string;
}

function SettingRow({ icon: Icon, label, description, onClick, right, danger, as = "button", href }: SettingRowProps) {
  const cls = cn(
    "flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors",
    danger ? "text-destructive hover:bg-destructive/8" : "hover:bg-accent/40"
  );
  const inner = (
    <>
      <span
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
          danger ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"
        )}
      >
        <Icon className="h-4.5 w-4.5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {description && <span className="block text-xs text-muted-foreground">{description}</span>}
      </span>
      {right ?? (onClick || as === "a" ? <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : null)}
    </>
  );
  if (as === "a" && href) {
    return (
      <li>
        <a href={href} className={cls}>
          {inner}
        </a>
      </li>
    );
  }
  return (
    <li>
      <button type="button" onClick={onClick} className={cls}>
        {inner}
      </button>
    </li>
  );
}

export function ProfileView() {
  const user = useAuthStore((s) => s.user);
  const provider = useAuthStore((s) => s.provider);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const logout = useAuthStore((s) => s.logout);
  const reader = useReaderStore();
  const [confirmLogout, setConfirmLogout] = useState(false);

  // Danh sach bo truyen/phim dang theo doi (nhan thong bao khi co noi dung moi)
  const follows = useQuery({
    queryKey: ["my-follows"],
    queryFn: () => api.get<{ items: Array<{ targetType: "manga" | "video_series"; targetId: string; title: string }> }>("/api/follows/mine"),
  });
  const followedItems = follows.data?.items ?? [];

  const modeLabel = reader.mode === "vertical" ? "Cuộn dọc" : "Từng trang";

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Cá nhân</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">Tài khoản, giao diện và cài đặt đọc</p>
      </div>

      {/* Tài khoản */}
      <section className="flex items-center gap-4 rounded-2xl border bg-card p-4 sm:p-5" aria-label="Tài khoản">
        <div
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xl font-bold uppercase text-primary"
          aria-hidden
        >
          {user?.email?.charAt(0) ?? "?"}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold">{user?.email}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
            {isAdmin ? "Quản trị viên" : "Thành viên"} · {provider === "supabase" ? "Supabase Auth" : "Local"}
          </p>
        </div>
      </section>

      {/* Đang theo dõi */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Đang theo dõi">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-bold">
          <Bell className="h-4 w-4 text-primary" aria-hidden />
          Đang theo dõi
        </h2>
        {followedItems.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Bấm <span className="font-semibold">Theo dõi</span> ở trang truyện hoặc phim để nhận thông báo khi có chương/tập mới.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {followedItems.map((f) => (
              <li key={`${f.targetType}:${f.targetId}`}>
                <a
                  href={f.targetType === "manga" ? `#/manga/${f.targetId}` : `#/cinema/series/${f.targetId}`}
                  className="press-feedback inline-flex items-center gap-1 rounded-full border bg-background px-3 py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary"
                >
                  {f.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Giao diện */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Giao diện">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-bold">
          <Sun className="h-4 w-4 text-primary" aria-hidden />
          Giao diện
        </h2>
        <ThemePicker />
      </section>

      {/* Cài đặt đọc mặc định — xem nhanh hiện trạng (đổi trong reader) */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Cài đặt đọc mặc định">
        <h2 className="mb-1 flex items-center gap-2 text-sm font-bold">
          <BookOpenText className="h-4 w-4 text-primary" aria-hidden />
          Đọc truyện
        </h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Thiết lập mặc định áp dụng cho trình đọc. Đổi chi tiết (kích thước ảnh, hướng đọc, nền…) ngay trong trình đọc.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-muted/60 px-3 py-2.5">
            <p className="text-[11px] text-muted-foreground">Chế độ đọc</p>
            <p className="text-sm font-semibold">{modeLabel}</p>
          </div>
          <div className="rounded-xl bg-muted/60 px-3 py-2.5">
            <p className="text-[11px] text-muted-foreground">Nền đọc</p>
            <p className="text-sm font-semibold">
              {reader.background === "dark" ? "Tối" : reader.background === "black" ? "Đen" : "Sáng"}
            </p>
          </div>
        </div>
      </section>

      {/* Mục khác */}
      <nav aria-label="Cài đặt khác">
        <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
          {isAdmin && (
            <>
              <SettingRow
                icon={UserRound}
                label="Quản lý thể loại"
                description="Sắp xếp và dọn danh mục thể loại"
                as="a"
                href="#/admin/genres"
              />
              <SettingRow
                icon={ShieldCheck}
                label="Khu vực quản trị"
                description="Truyện, upload, lưu trữ R2 và cài đặt hệ thống"
                as="a"
                href="#/admin"
              />
            </>
          )}
          <SettingRow
            icon={LogOut}
            label="Đăng xuất"
            danger
            onClick={() => setConfirmLogout(true)}
          />
        </ul>
      </nav>

      <p className="pb-2 text-center text-xs text-muted-foreground">
        Tsundoku — Thư viện truyện tranh cá nhân
      </p>

      <ConfirmDialog
        open={confirmLogout}
        onOpenChange={setConfirmLogout}
        title="Đăng xuất?"
        description="Bạn sẽ cần đăng nhập lại để tiếp tục đọc và quản lý thư viện."
        confirmLabel="Đăng xuất"
        destructive
        onConfirm={async () => {
          await logout();
          window.location.hash = "#/";
        }}
      />
    </div>
  );
}
