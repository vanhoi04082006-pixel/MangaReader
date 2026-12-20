"use client";

// Chuong thong bao trong app: badge chua doc, dropdown danh sach,
// danh dau da doc, bam de mo noi dung lien quan.

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { api } from "@/lib/client/api";
import { navigate } from "@/lib/client/hash-router";
import { formatDateTime } from "@/utils/format";
import { cn } from "@/lib/utils";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

/** Cai dat "Nhan thong bao trong ung dung" (trang Cai dat ghi, chuong doc). */
export const NOTIFICATIONS_ENABLED_KEY = "mr-notifications-enabled";
function readNotificationsEnabled(): boolean {
  try { return localStorage.getItem(NOTIFICATIONS_ENABLED_KEY) !== "0"; } catch { return true; }
}

export function NotificationsBell({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(readNotificationsEnabled);
  const ref = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const key = ["notifications"];

  // Dong bo khi bat/tat o trang Cai dat (cung tab) hoac tab khac
  useEffect(() => {
    const sync = () => setEnabled(readNotificationsEnabled());
    window.addEventListener("mr-settings-changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("mr-settings-changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const { data } = useQuery({
    queryKey: key,
    enabled,
    queryFn: () => api.get<{ items: NotificationItem[]; unread: number; total: number }>("/api/notifications?page=1&pageSize=20"),
  });
  const unread = data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const markAll = async () => {
    try {
      await api.post("/api/notifications/read", {});
      await queryClient.invalidateQueries({ queryKey: key });
    } catch {
      // best effort
    }
  };

  // Tat "Nhan thong bao trong ung dung" o trang Cai dat -> an chuong hoan toan
  if (!enabled) return null;

  const openItem = async (n: NotificationItem) => {
    setOpen(false);
    if (!n.readAt) {
      try {
        await api.post("/api/notifications/read", { ids: [n.id] });
        await queryClient.invalidateQueries({ queryKey: key });
      } catch {
        // best effort
      }
    }
    if (n.link) navigate(n.link);
  };

  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={unread > 0 ? `Thông báo (${unread} chưa đọc)` : "Thông báo"}
        aria-expanded={open}
        className="press-feedback relative rounded-md p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Bell className="h-4.5 w-4.5" aria-hidden />
        {unread > 0 && (
          <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Thông báo"
          className="fixed inset-x-3 top-14 z-50 mt-2 overflow-hidden rounded-xl border bg-popover shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:w-80"
        >
          <div className="flex items-center justify-between border-b px-3 py-2">
            <p className="text-sm font-bold">Thông báo</p>
            {unread > 0 && (
              <button type="button" onClick={() => void markAll()} className="text-xs font-medium text-primary hover:underline">
                Đánh dấu đã đọc
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {(data?.items ?? []).length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">Chưa có thông báo</p>
            ) : (
              <ul className="divide-y">
                {(data?.items ?? []).map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => void openItem(n)}
                      className={cn(
                        "flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-accent/60",
                        !n.readAt && "bg-primary/5"
                      )}
                    >
                      <span className="flex w-full items-center gap-2">
                        <span className={cn("line-clamp-1 flex-1 text-sm", n.readAt ? "font-medium" : "font-bold")}>{n.title}</span>
                        {!n.readAt && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Chưa đọc" />}
                      </span>
                      {n.body && <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>}
                      <span className="text-[11px] text-muted-foreground">{formatDateTime(n.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
