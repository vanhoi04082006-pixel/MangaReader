"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { motion } from "framer-motion";
import {
  Heart,
  History,
  House,
  LibraryBig,
  LogOut,
  Moon,
  Search,
  Sun,
  UserRound,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { navigate, updateRouteQuery, useHashRoute } from "@/lib/client/hash-router";
import { ProductSwitcher } from "@/components/layout/product-switcher";
import { NotificationsBell } from "@/features/community/notifications-bell";
import { useAuthStore } from "@/store/auth-store";
import { cn } from "@/lib/utils";

// =============================================================
// READER APP SHELL — trải nghiệm đọc truyện.
// Mobile: header gọn + bottom nav 5 mục (safe-area).
// Desktop: sidebar trái. KHÔNG chứa công cụ quản trị.
// =============================================================

const NAV_ITEMS = [
  { href: "/", label: "Trang chủ", icon: House, match: (seg: string) => seg === "" },
  { href: "/library", label: "Thư viện", icon: LibraryBig, match: (seg: string) => seg === "library" },
  { href: "/favorites", label: "Yêu thích", icon: Heart, match: (seg: string) => seg === "favorites" },
  { href: "/history", label: "Lịch sử", icon: History, match: (seg: string) => seg === "history" },
  { href: "/profile", label: "Cá nhân", icon: UserRound, match: (seg: string) => seg === "profile" },
] as const;

/** Tìm kiếm toàn cục — giữ nguyên bộ lọc đang áp dụng ở thư viện. */
function GlobalSearch() {
  const route = useHashRoute();
  const routeSearch = route.query.get("search") ?? "";
  const [search, setSearch] = useState(routeSearch);
  const [prevRouteSearch, setPrevRouteSearch] = useState(routeSearch);

  // Đồng bộ khi query thay đổi từ router (back/forward) — derived state pattern
  if (prevRouteSearch !== routeSearch) {
    setPrevRouteSearch(routeSearch);
    setSearch(routeSearch);
  }

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Dọn timer khi unmount — tránh debounce "ma" tự navigate sau khi đã rời
  // shell (VD: đang ở reader mà timer cũ vẫn bắn chuyển hướng /library).
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const routeQueryRef = useRef(route.query);
  useEffect(() => {
    routeQueryRef.current = route.query;
  }, [route.query]);

  const onSearchChange = (value: string) => {
    setSearch(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const qs = updateRouteQuery(routeQueryRef.current, {
        search: value.trim() || null,
        page: null,
      });
      navigate(`/library${qs}`, { replace: true });
    }, 400);
  };

  // Phím tắt "/" hoặc Ctrl+K — tập trung vào ô tìm kiếm
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || e.key === "/") {
        if (document.activeElement?.tagName === "INPUT") return;
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="relative min-w-0 flex-1 sm:max-w-xs md:max-w-sm">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        ref={inputRef}
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (debounceRef.current) clearTimeout(debounceRef.current);
            const qs = updateRouteQuery(routeQueryRef.current, {
              search: search.trim() || null,
              page: null,
            });
            navigate(`/library${qs}`, { replace: true });
          }
          if (e.key === "Escape") (e.target as HTMLInputElement).blur();
        }}
        placeholder="Tìm truyện, tác giả…"
        className="h-9 rounded-full border-transparent bg-muted/70 pl-9 pr-8 focus-visible:bg-background"
        aria-label="Tìm kiếm truyện"
      />
      {search ? (
        <button
          type="button"
          onClick={() => onSearchChange("")}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground transition-colors hover:text-foreground"
          aria-label="Xóa tìm kiếm"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : (
        <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground lg:block">
          /
        </kbd>
      )}
    </div>
  );
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return (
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
  );
}

/** Sidebar desktop — 5 mục điều hướng đọc truyện + tài khoản. */
function ReaderSidebar() {
  const route = useHashRoute();
  const activeSeg = route.segments[0] ?? "";
  const user = useAuthStore((s) => s.user);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const logout = useAuthStore((s) => s.logout);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-5 pb-4 pt-5">
        <img src="/mascots/badge.png" alt="" aria-hidden className="h-9 w-9 rounded-xl" />
        <div className="min-w-0">
          <p className="text-[15px] font-extrabold leading-tight tracking-tight">Tsundoku</p>
          <p className="text-[11px] text-muted-foreground">Thư viện truyện tranh cá nhân</p>
        </div>
      </div>
      <div className="px-5 pb-4">
        <ProductSwitcher active="manga" />
      </div>

      <nav className="flex flex-1 flex-col gap-1 px-3 pt-2" aria-label="Điều hướng đọc truyện">
        {NAV_ITEMS.map((item) => {
          const active = item.match(activeSeg);
          return (
            <a
              key={item.href}
              href={`#${item.href}`}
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
                  layoutId="reader-sidebar-active"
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
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-1.5">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold uppercase text-primary"
            aria-hidden
          >
            {user?.email?.charAt(0) ?? "?"}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{user?.email}</p>
            <p className="text-xs text-muted-foreground">{isAdmin ? "Quản trị viên" : "Thành viên"}</p>
          </div>
          <button
            onClick={() => {
              void logout();
              navigate("/");
            }}
            className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            title="Đăng xuất"
            aria-label="Đăng xuất"
          >
            <LogOut className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Bottom navigation mobile — 5 mục, safe-area, active pill phía trên. */
function ReaderBottomNav() {
  const route = useHashRoute();
  const activeSeg = route.segments[0] ?? "";

  return (
    <nav
      aria-label="Điều hướng chính"
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur-md md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      <div className="mx-auto flex max-w-lg items-stretch justify-around">
        {NAV_ITEMS.map((item) => {
          const active = item.match(activeSeg);
          return (
            <a
              key={item.href}
              href={`#${item.href}`}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              className={cn(
                "press-feedback relative flex min-w-14 flex-1 flex-col items-center gap-0.5 px-1 pb-1.5 pt-2 text-[11px] font-medium transition-colors",
                active ? "text-primary" : "text-muted-foreground"
              )}
            >
              {active && (
                <motion.span
                  layoutId="reader-bottomnav-active"
                  className="absolute top-0 h-0.5 w-8 rounded-full bg-primary"
                  transition={{ type: "spring", stiffness: 500, damping: 35 }}
                />
              )}
              <item.icon className="h-5 w-5" aria-hidden />
              <span className="truncate">{item.label}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

export function ReaderAppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      {/* Sidebar desktop */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-sidebar-border bg-sidebar md:flex md:flex-col">
        <ReaderSidebar />
      </aside>

      <div className="flex min-h-screen flex-col md:pl-60">
        {/* Header: logo mobile + tìm kiếm + theme */}
        <header className="sticky top-0 z-20 border-b bg-background/80 pt-safe backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-2 px-3 sm:px-4 md:gap-3 md:px-8">
            <a href="#/" className="flex shrink-0 items-center gap-2 md:hidden" aria-label="Về trang chủ">
              <img src="/mascots/badge.png" alt="" aria-hidden className="h-8 w-8 rounded-lg" />
            </a>
            <GlobalSearch />
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <ProductSwitcher active="manga" className="md:hidden" />
              <NotificationsBell />
              <ThemeToggle />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 pb-[calc(4.75rem+env(safe-area-inset-bottom,0px))] pt-4 sm:px-4 md:px-8 md:pb-10 md:pt-6">
          {children}
        </main>
      </div>

      <ReaderBottomNav />
    </div>
  );
}
