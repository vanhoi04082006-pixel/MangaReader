"use client";

import { useId, useState } from "react";
import { useTheme } from "next-themes";
import { motion } from "framer-motion";
import {
  BookOpen,
  Clapperboard,
  HardDrive,
  House,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  Tags,
  Upload,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { navigate, useHashRoute } from "@/lib/client/hash-router";
import { ProductSwitcher } from "@/components/layout/product-switcher";
import { useAuthStore } from "@/store/auth-store";
import { cn } from "@/lib/utils";

// =============================================================
// ADMIN APP SHELL — khu vực quản trị độc lập (#/admin/…).
// Sidebar riêng (desktop) + drawer menu (mobile).
// Tách biệt hoàn toàn khỏi trải nghiệm đọc truyện.
// =============================================================

interface AdminNavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ADMIN_NAV: Array<{ section: string; items: AdminNavItem[] }> = [
  {
    section: "Tổng quan",
    items: [{ href: "/admin", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    section: "Nội dung",
    items: [
      { href: "/admin/mangas", label: "Quản lý truyện", icon: BookOpen },
      { href: "/admin/upload", label: "Thêm & nhập truyện", icon: Upload },
      { href: "/admin/genres", label: "Thể loại truyện", icon: Tags },
    ],
  },
  {
    section: "Cinema",
    items: [
      { href: "/admin/cinema", label: "Bộ phim", icon: Clapperboard },
      { href: "/admin/cinema/new", label: "Thêm & nhập phim", icon: Upload },
    ],
  },
  {
    section: "Hệ thống",
    items: [
      { href: "/admin/users", label: "Người dùng", icon: Users },
      { href: "/admin/storage", label: "Lưu trữ", icon: HardDrive },
      { href: "/admin/settings", label: "Cài đặt hệ thống", icon: Settings },
    ],
  },
];

function matchActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function AdminNavList({ onNavigate }: { onNavigate?: () => void }) {
  const route = useHashRoute();
  const pathname = route.path;
  const logout = useAuthStore((s) => s.logout);
  // layoutId duy nhất mỗi instance — sidebar desktop + drawer mobile cùng mount
  // đồng thời (drawer portaled) sẽ gây glitch animation nếu trùng layoutId
  const activeLayoutId = useId();

  return (
    <div className="flex h-full flex-col">
      <nav className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 pt-2" aria-label="Điều hướng quản trị">
        {ADMIN_NAV.map((group) => (
          <div key={group.section}>
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
              {group.section}
            </p>
            <div className="flex flex-col gap-1">
              {group.items.map((item) => {
                const active = matchActive(pathname, item.href);
                return (
                  <a
                    key={item.href}
                    href={`#${item.href}`}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "press-feedback relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                      active
                        ? "text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId={activeLayoutId}
                        className="absolute inset-0 rounded-lg bg-accent"
                        transition={{ type: "spring", stiffness: 400, damping: 32 }}
                      />
                    )}
                    <item.icon
                      className={cn("relative z-10 h-4.5 w-4.5", active && "text-primary")}
                      aria-hidden
                    />
                    <span className="relative z-10">{item.label}</span>
                  </a>
                );
              })}
            </div>
          </div>
        ))}

        {/* Về ứng dụng đọc */}
        <div className="mt-auto pb-3">
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
            Trải nghiệm đọc
          </p>
          <a
            href="#/"
            onClick={onNavigate}
            className="press-feedback flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
          >
            <House className="h-4.5 w-4.5" aria-hidden />
            Xem ứng dụng đọc truyện
          </a>
        </div>
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <AdminUserCard onNavigate={onNavigate} onLogout={() => void logout()} />
      </div>
    </div>
  );
}

function AdminUserCard({
  onNavigate,
  onLogout,
}: {
  onNavigate?: () => void;
  onLogout: () => void;
}) {
  const user = useAuthStore((s) => s.user);
  return (
    <div className="flex items-center gap-3 rounded-lg px-2 py-1.5">
      <div
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold uppercase text-primary"
        aria-hidden
      >
        {user?.email?.charAt(0) ?? "?"}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{user?.email}</p>
        <p className="text-xs text-muted-foreground">Quản trị viên</p>
      </div>
      <button
        onClick={() => {
          onNavigate?.();
          onLogout();
          navigate("/");
        }}
        className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
        title="Đăng xuất"
        aria-label="Đăng xuất"
      >
        <LogOut className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

/** Tiêu đề trang hiện tại cho header mobile + drawer trigger. */
function adminTitle(pathname: string): string {
  if (pathname === "/admin") return "Dashboard";
  if (pathname.startsWith("/admin/mangas/")) return "Chi tiết truyện";
  if (pathname.startsWith("/admin/mangas")) return "Quản lý truyện";
  if (pathname.startsWith("/admin/upload")) return "Thêm & nhập truyện";
  if (pathname.startsWith("/admin/genres")) return "Thể loại";
  if (pathname.startsWith("/admin/users")) return "Người dùng";
  if (pathname.startsWith("/admin/storage")) return "Lưu trữ R2";
  if (pathname.startsWith("/admin/settings")) return "Cài đặt hệ thống";
  return "Quản trị";
}

export function AdminAppShell({ children }: { children: React.ReactNode }) {
  const route = useHashRoute();
  const { theme, setTheme } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-background">
      {/* Sidebar desktop */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-sidebar-border bg-sidebar md:flex md:flex-col">
        <div className="flex items-center gap-2.5 px-5 pb-4 pt-5">
          <img src="/mascots/badge.png" alt="" aria-hidden className="h-9 w-9 rounded-xl" />
          <div className="min-w-0">
            <p className="text-[15px] font-extrabold leading-tight tracking-tight">Tsundoku</p>
            <p className="text-[11px] text-muted-foreground">Khu vực quản trị</p>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <AdminNavList />
        </div>
      </aside>

      <div className="flex min-h-screen flex-col md:pl-60">
        {/* Header */}
        <header className="sticky top-0 z-20 border-b bg-background/80 pt-safe backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-2 px-3 sm:px-4 md:px-8">
            {/* Mobile: drawer menu */}
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 md:hidden"
                  aria-label="Mở menu quản trị"
                >
                  <Menu className="h-5 w-5" aria-hidden />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 border-sidebar-border bg-sidebar p-0">
                <SheetHeader className="border-b border-sidebar-border px-5 py-4">
                  <SheetTitle className="text-left text-[15px] font-extrabold tracking-tight">
                    Tsundoku · Quản trị
                  </SheetTitle>
                </SheetHeader>
                <div className="flex h-[calc(100%-4.5rem)] flex-col">
                  <AdminNavList onNavigate={() => setMenuOpen(false)} />
                </div>
              </SheetContent>
            </Sheet>

            <span className="truncate text-[13px] font-semibold text-muted-foreground md:hidden">
              Quản trị · {adminTitle(route.path)}
            </span>

            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <ProductSwitcher active={route.path.startsWith("/admin/cinema") ? "cinema" : "manga"} className="hidden sm:inline-flex" />
              <a
                href="#/"
                className="press-feedback hidden items-center gap-2 rounded-full border bg-background px-3.5 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground sm:inline-flex"
              >
                <House className="h-3.5 w-3.5" aria-hidden />
                Xem ứng dụng đọc
              </a>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                aria-label="Chuyển đổi giao diện sáng/tối"
                className="h-9 w-9"
              >
                <Sun className="h-4.5 w-4.5 scale-100 rotate-0 transition-transform dark:scale-0 dark:-rotate-90" aria-hidden />
                <Moon className="absolute h-4.5 w-4.5 scale-0 rotate-90 transition-transform dark:scale-100 dark:rotate-0" aria-hidden />
              </Button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 pb-10 pt-4 sm:px-4 md:px-8 md:pt-6">
          {children}
        </main>
      </div>
    </div>
  );
}
