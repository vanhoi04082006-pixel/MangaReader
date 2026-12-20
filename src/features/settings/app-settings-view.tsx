"use client";

// Cai dat ung dung (dung chung Manga + Cinema): giao dien, doc truyen,
// xem phim, thong bao, du lieu cuc bo va tai khoan.

import { useState } from "react";
import { Bell, Clapperboard, Database, LogOut, MonitorSmartphone, Palette, BookOpenText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { ThemePicker } from "@/components/common/theme-picker";
import { useAuthStore } from "@/store/auth-store";
import { useReaderStore } from "@/store/reader-store";
import { navigate } from "@/lib/client/hash-router";
import { cn } from "@/lib/utils";

const AUTO_NEXT_KEY = "mr-cinema-autonext";
const NOTIF_KEY = "mr-notifications-enabled";

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors",
        checked ? "bg-primary" : "bg-muted-foreground/30"
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-5 w-5 rounded-full bg-background shadow transition-transform",
          checked ? "translate-x-[22px]" : "translate-x-0.5"
        )}
      />
    </button>
  );
}

export function AppSettingsView() {
  const user = useAuthStore((s) => s.user);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const logout = useAuthStore((s) => s.logout);
  const reader = useReaderStore();
  const [autoNext, setAutoNext] = useState(() => readBool(AUTO_NEXT_KEY, false));
  const [notifications, setNotifications] = useState(() => readBool(NOTIF_KEY, true));
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const updateAutoNext = (v: boolean) => {
    setAutoNext(v);
    try { localStorage.setItem(AUTO_NEXT_KEY, v ? "1" : "0"); } catch {}
  };
  const updateNotifications = (v: boolean) => {
    setNotifications(v);
    try { localStorage.setItem(NOTIF_KEY, v ? "1" : "0"); } catch {}
    window.dispatchEvent(new Event("mr-settings-changed"));
  };
  const resetLocal = () => {
    try {
      for (const k of [AUTO_NEXT_KEY, NOTIF_KEY, "tsundoku-reader-settings"]) localStorage.removeItem(k);
    } catch {}
    reader.update({ mode: "vertical", fit: "width", direction: "ltr", background: "dark", pageGap: 8, preloadCount: 3 });
    setAutoNext(false);
    setNotifications(true);
    window.dispatchEvent(new Event("mr-settings-changed"));
    setConfirmReset(false);
  };

  const sectionCls = "rounded-2xl border bg-card p-4 sm:p-5";
  const titleCls = "mb-3 flex items-center gap-2 text-sm font-bold";

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Cài đặt</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">Áp dụng cho cả Manga và Cinema trên thiết bị này</p>
      </div>

      {/* Giao dien */}
      <section className={sectionCls} aria-label="Giao diện">
        <h2 className={titleCls}><Palette className="h-4 w-4 text-primary" aria-hidden /> Giao diện</h2>
        <ThemePicker />
      </section>

      {/* Doc truyen */}
      <section className={sectionCls} aria-label="Cài đặt đọc truyện">
        <h2 className={titleCls}><BookOpenText className="h-4 w-4 text-primary" aria-hidden /> Đọc truyện</h2>
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Chế độ đọc</span>
            <div className="flex gap-1.5">
              {(["vertical", "paged"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => reader.update({ mode: m })}
                  aria-pressed={reader.mode === m}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    reader.mode === m ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {m === "vertical" ? "Cuộn dọc" : "Từng trang"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Nền đọc</span>
            <div className="flex gap-1.5">
              {(["light", "dark", "black"] as const).map((bg) => (
                <button
                  key={bg}
                  type="button"
                  onClick={() => reader.update({ background: bg })}
                  aria-pressed={reader.background === bg}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    reader.background === bg ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {bg === "light" ? "Sáng" : bg === "dark" ? "Tối" : "Đen"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Tải trước số trang</span>
            <select
              value={reader.preloadCount}
              onChange={(e) => reader.update({ preloadCount: Number(e.target.value) })}
              aria-label="Số trang tải trước"
              className="h-8 rounded-md border bg-background px-2 text-xs font-semibold"
            >
              {[1, 3, 5, 8].map((n) => <option key={n} value={n}>{n} trang</option>)}
            </select>
          </div>
        </div>
      </section>

      {/* Xem phim */}
      <section className={sectionCls} aria-label="Cài đặt xem phim">
        <h2 className={titleCls}><Clapperboard className="h-4 w-4 text-primary" aria-hidden /> Xem phim</h2>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>
            <span className="block font-medium">Tự động chuyển tập tiếp</span>
            <span className="block text-xs text-muted-foreground">Hết tập tự phát tập kế tiếp</span>
          </span>
          <Toggle checked={autoNext} onChange={updateAutoNext} label="Tự động tập tiếp" />
        </div>
      </section>

      {/* Thong bao */}
      <section className={sectionCls} aria-label="Thông báo">
        <h2 className={titleCls}><Bell className="h-4 w-4 text-primary" aria-hidden /> Thông báo</h2>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>
            <span className="block font-medium">Hiện chuông thông báo</span>
            <span className="block text-xs text-muted-foreground">Thông báo chương/tập mới của bộ bạn theo dõi</span>
          </span>
          <Toggle checked={notifications} onChange={updateNotifications} label="Hiện chuông thông báo" />
        </div>
      </section>

      {/* Du lieu */}
      <section className={sectionCls} aria-label="Dữ liệu cục bộ">
        <h2 className={titleCls}><Database className="h-4 w-4 text-primary" aria-hidden /> Dữ liệu trên thiết bị</h2>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Xóa cài đặt cục bộ và đưa về mặc định</span>
          <Button variant="outline" size="sm" onClick={() => setConfirmReset(true)}>Đặt lại cài đặt</Button>
        </div>
      </section>

      {/* Tai khoan */}
      <section className={sectionCls} aria-label="Tài khoản">
        <h2 className={titleCls}><MonitorSmartphone className="h-4 w-4 text-primary" aria-hidden /> Tài khoản</h2>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="min-w-0">
            <span className="block truncate font-medium">{user?.email}</span>
            <span className="block text-xs text-muted-foreground">{isAdmin ? "Quản trị viên" : "Thành viên"}</span>
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate("/profile")}>Trang cá nhân</Button>
            <Button variant="outline" size="sm" className="gap-1.5 text-destructive" onClick={() => setConfirmLogout(true)}>
              <LogOut className="h-4 w-4" aria-hidden /> Đăng xuất
            </Button>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Đặt lại cài đặt?"
        description="Cài đặt giao diện đọc, tự động tập tiếp và thông báo trên thiết bị này sẽ về mặc định."
        confirmLabel="Đặt lại"
        destructive
        onConfirm={async () => resetLocal()}
      />
      <ConfirmDialog
        open={confirmLogout}
        onOpenChange={setConfirmLogout}
        title="Đăng xuất?"
        description="Bạn sẽ cần đăng nhập lại để tiếp tục."
        confirmLabel="Đăng xuất"
        destructive
        onConfirm={async () => { await logout(); navigate("/"); }}
      />
    </div>
  );
}
