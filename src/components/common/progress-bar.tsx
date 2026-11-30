"use client";

import { cn } from "@/lib/utils";

interface ProgressBarProps {
  /** 0..100 */
  value: number;
  className?: string;
  /** Màu chủ đạo khác khi cần (vd cảnh báo dung lượng) */
  tone?: "primary" | "warning" | "danger";
  label?: string;
}

const TONES = {
  primary: "bg-primary",
  warning: "bg-amber-500",
  danger: "bg-destructive",
} as const;

/** Thanh tiến độ mảnh, dùng thống nhất cho tiến độ đọc và quota. */
export function ProgressBar({ value, className, tone = "primary", label }: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-300", TONES[tone])}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
