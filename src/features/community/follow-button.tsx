"use client";

// Nut theo doi bo truyen/bo phim: nhan thong bao khi co chuong/tap moi.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import { toast } from "sonner";

export function FollowButton({
  targetType,
  targetId,
}: {
  targetType: "manga" | "video_series";
  targetId: string;
}) {
  const queryClient = useQueryClient();
  const key = ["follow", targetType, targetId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ following: boolean; count: number }>(`/api/follows?targetType=${targetType}&targetId=${targetId}`),
  });
  const following = data?.following ?? false;

  const toggle = async () => {
    try {
      const res = await api.post<{ following: boolean }>("/api/follows", { targetType, targetId });
      await queryClient.invalidateQueries({ queryKey: key });
      toast.success(res.following ? "Đã theo dõi — bạn sẽ nhận thông báo khi có tập/chương mới." : "Đã bỏ theo dõi.");
    } catch {
      toast.error("Thao tác theo dõi thất bại. Vui lòng thử lại.");
    }
  };

  return (
    <Button variant="outline" size="sm" className="gap-2" onClick={() => void toggle()} aria-pressed={following}>
      {following ? (
        <BellRing className="h-4 w-4 fill-primary/20 text-primary" aria-hidden />
      ) : (
        <Bell className="h-4 w-4" aria-hidden />
      )}
      {following ? `Đang theo dõi${data?.count ? ` (${data.count})` : ""}` : "Theo dõi"}
    </Button>
  );
}
