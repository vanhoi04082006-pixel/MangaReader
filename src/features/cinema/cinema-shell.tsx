"use client";

// Cinema Shell — trai nghiem xem phim tach biet hoan toan khoi Manga:
// header rieng (logo + switcher + search + nav), bottom nav mobile rieng,
// theme toi dien anh qua .cinema-scope (globals.css), khong dung shell manga.

import { useState } from "react";
import { Clapperboard, Heart, History, House, Search, UserRound } from "lucide-react";
import { ProductSwitcher } from "@/components/layout/product-switcher";
import { NotificationsBell } from "@/features/community/notifications-bell";
import { useHashRoute, navigate } from "@/lib/client/hash-router";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/cinema", label: "Trang chủ", icon: House, match: (seg: string, path: string) => path === "/cinema" || seg === "cinema" && path === "/cinema" },
  { href: "/cinema/library", label: "Phim bộ", icon: Clapperboard, match: (seg: string, path: string) => path.startsWith("/cinema/library") },
  { href: "/cinema/favorites", label: "Yêu thích", icon: Heart, match: (_s: string, path: string) => path.startsWith("/cinema/favorites") },
  { href: "/cinema/history", label: "Đang xem", icon: History, match: (_s: string, path: string) => path.startsWith("/cinema/history") },
  { href: "/cinema/account", label: "Cá nhân", icon: UserRound, match: (_s: string, path: string) => path.startsWith("/cinema/account") },
];

export function CinemaShell({ children }: { children: React.ReactNode }) {
  const route = useHashRoute();
  const [q, setQ] = useState("");
  const activePath = route.path;

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    navigate(term ? `/cinema/library?search=${encodeURIComponent(term)}` : "/cinema/library");
  };

  return (
    <div className="cinema-scope min-h-screen">
      {/* Header rieng cua Cinema */}
      <header className="sticky top-0 z-30 border-b border-border/60 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-3 px-3 sm:px-4 md:px-8">
          <a href="#/cinema" className="flex shrink-0 items-center gap-2" aria-label="Cinema — Trang chủ">
            <img src="/mascots/badge.png" alt="" aria-hidden className="h-8 w-8 rounded-lg" />
            <span className="hidden items-baseline gap-1.5 sm:flex">
              <span className="text-[15px] font-extrabold tracking-tight">MangaReader</span>
              <span className="rounded-sm bg-primary px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary-foreground">
                Cinema
              </span>
            </span>
          </a>

          <nav className="ml-2 hidden items-center gap-1 lg:flex" aria-label="Điều hướng Cinema">
            {NAV_ITEMS.map((item) => {
              const active = item.match("cinema", activePath);
              return (
                <a
                  key={item.href}
                  href={`#${item.href}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "press-feedback rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                  )}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <form onSubmit={submitSearch} className="relative ml-auto hidden w-52 shrink-0 sm:block lg:w-64" role="search">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm phim…"
              aria-label="Tìm kiếm phim"
              className="h-9 w-full rounded-full border border-input bg-card pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/60"
            />
          </form>

          <NotificationsBell />
          <ProductSwitcher active="cinema" className="ml-auto shrink-0 sm:ml-0" />
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 pb-[calc(4.75rem+env(safe-area-inset-bottom,0px))] pt-4 sm:px-4 md:px-8 md:pb-10 md:pt-6">
        {children}
      </main>

      {/* Bottom navigation mobile rieng cho Cinema */}
      <nav
        aria-label="Điều hướng Cinema"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border/60 bg-background/95 backdrop-blur-md lg:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="mx-auto flex max-w-lg items-stretch justify-around">
          {NAV_ITEMS.map((item) => {
            const active = item.match("cinema", activePath);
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
                {active && <span className="absolute top-0 h-0.5 w-8 rounded-full bg-primary" />}
                <item.icon className="h-5 w-5" aria-hidden />
                <span className="truncate">{item.label}</span>
              </a>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
