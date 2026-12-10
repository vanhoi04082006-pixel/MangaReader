"use client";

// Product Switcher — chuyen doi giua hai trai nghiem Manga va Cinema
// (giu nguyen phien dang nhap, luu lua chon gan nhat vao localStorage).

import { BookOpen, Clapperboard } from "lucide-react";
import { cn } from "@/lib/utils";

export type ProductKind = "manga" | "cinema";

export function getStoredProduct(): ProductKind {
  try {
    return localStorage.getItem("mr-product") === "cinema" ? "cinema" : "manga";
  } catch {
    return "manga";
  }
}

export function storeProduct(p: ProductKind) {
  try {
    localStorage.setItem("mr-product", p);
  } catch {}
}

export function ProductSwitcher({
  active,
  className,
}: {
  active: ProductKind;
  className?: string;
}) {
  const itemCls = (isActive: boolean) =>
    cn(
      "press-feedback inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
      isActive
        ? "bg-background text-foreground shadow-sm"
        : "text-muted-foreground hover:text-foreground"
    );
  return (
    <div
      className={cn("inline-flex items-center gap-0.5 rounded-full border bg-muted/60 p-0.5", className)}
      role="group"
      aria-label="Chuyển đổi sản phẩm"
    >
      <a
        href="#/"
        className={itemCls(active === "manga")}
        aria-label="Manga — Đọc truyện"
        aria-current={active === "manga" ? "page" : undefined}
        onClick={() => storeProduct("manga")}
      >
        <BookOpen className="h-3.5 w-3.5" aria-hidden />
        <span className="hidden min-[430px]:inline">Manga</span>
      </a>
      <a
        href="#/cinema"
        className={itemCls(active === "cinema")}
        aria-label="Cinema — Xem phim"
        aria-current={active === "cinema" ? "page" : undefined}
        onClick={() => storeProduct("cinema")}
      >
        <Clapperboard className="h-3.5 w-3.5" aria-hidden />
        <span className="hidden min-[430px]:inline">Cinema</span>
      </a>
    </div>
  );
}
