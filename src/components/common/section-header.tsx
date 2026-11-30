"use client";

import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface SectionHeaderProps {
  icon?: LucideIcon;
  title: string;
  /** Nhãn nút "xem tất cả" — render link khi có */
  actionLabel?: string;
  onAction?: () => void;
  /** Nội dung thay thế ở bên phải (vd số lượng) */
  right?: React.ReactNode;
  className?: string;
}

/**
 * Tiêu đề section thống nhất: icon + tiêu đề + hành động bên phải.
 * Dùng cho các section trên trang chủ, thư viện, dashboard admin.
 */
export function SectionHeader({ icon: Icon, title, actionLabel, onAction, right, className }: SectionHeaderProps) {
  return (
    <div className={cn("flex items-end justify-between gap-3", className)}>
      <h2 className="flex min-w-0 items-center gap-2 text-base font-bold tracking-tight sm:text-lg">
        {Icon && <Icon className="h-4.5 w-4.5 shrink-0 text-primary" aria-hidden />}
        <span className="truncate">{title}</span>
        {right != null && (
          <span className="shrink-0 text-xs font-normal text-muted-foreground">{right}</span>
        )}
      </h2>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="press-feedback flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {actionLabel}
          <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
