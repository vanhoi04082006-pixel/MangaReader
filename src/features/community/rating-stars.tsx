"use client";

// Danh gia sao 1-5 cho truyen/phim. Hien diem trung binh + so luot,
// bam sao de gui danh gia cua minh (can dang nhap).

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type { RatingSummaryDto } from "@/types";

export function RatingStars({
  targetType,
  targetId,
  className,
}: {
  targetType: "manga" | "video_series";
  targetId: string;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const [hover, setHover] = useState(0);
  const [saving, setSaving] = useState(false);

  const { data } = useQuery({
    queryKey: ["rating", targetType, targetId],
    queryFn: () => api.get<RatingSummaryDto>(`/api/ratings?targetType=${targetType}&targetId=${targetId}`),
  });
  const mine = data?.mine ?? 0;
  const shown = hover || mine;

  const setScore = async (score: number) => {
    if (saving) return;
    setSaving(true);
    try {
      const summary = await api.put<RatingSummaryDto>("/api/ratings", { targetType, targetId, score });
      queryClient.setQueryData(["rating", targetType, targetId], summary);
      toast.success("Đã gửi đánh giá của bạn.");
    } catch {
      toast.error("Gửi đánh giá thất bại. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <div
        className="flex items-center gap-0.5"
        role="group"
        aria-label="Đánh giá sao"
        onMouseLeave={() => setHover(0)}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onMouseEnter={() => setHover(n)}
            onClick={() => void setScore(n)}
            disabled={saving}
            aria-label={`${n} sao`}
            aria-pressed={mine === n}
            className="press-feedback rounded p-0.5 disabled:opacity-60"
          >
            <Star
              className={cn(
                "h-5 w-5 transition-colors",
                shown >= n ? "fill-primary text-primary" : "text-muted-foreground/40"
              )}
              aria-hidden
            />
          </button>
        ))}
      </div>
      <span className="text-sm text-muted-foreground">
        {data && data.count > 0 ? `${data.average.toFixed(1)}/5 · ${data.count} đánh giá` : "Chưa có đánh giá"}
      </span>
    </div>
  );
}
