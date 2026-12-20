"use client";

// Khoi binh luan dung chung cho truyen/phim: danh sach + gui + xoa
// (chu so huu hoac admin). Can dang nhap de gui.

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client/api";
import { useAuthStore } from "@/store/auth-store";
import { formatDateTime } from "@/utils/format";
import { toast } from "sonner";
import type { CommentDto, CommentsPageDto } from "@/types";

export function CommentsSection({
  targetType,
  targetId,
}: {
  targetType: "manga" | "chapter" | "video_series" | "video_episode";
  targetId: string;
}) {
  const queryClient = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const key = ["comments", targetType, targetId];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api.get<CommentsPageDto>(`/api/comments?targetType=${targetType}&targetId=${targetId}&page=1&pageSize=50`),
  });
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      await api.post("/api/comments", { targetType, targetId, content });
      setText("");
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Gửi bình luận thất bại.");
    } finally {
      setSending(false);
    }
  };

  const remove = async (id: string) => {
    setDeletingId(id);
    try {
      await api.del(`/api/comments/${id}`);
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Xóa bình luận thất bại.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section aria-label="Bình luận" className="space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
        <MessageSquare className="h-5 w-5 text-primary" aria-hidden />
        Bình luận{total > 0 ? ` (${total})` : ""}
      </h2>

      <form onSubmit={submit} className="flex items-start gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit(e);
          }}
          maxLength={2000}
          rows={2}
          placeholder="Viết bình luận… (Ctrl+Enter để gửi)"
          aria-label="Nội dung bình luận"
          className="min-h-[42px] w-full resize-y rounded-lg border bg-card px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/60"
        />
        <Button type="submit" size="sm" className="gap-1.5" disabled={sending || !text.trim()}>
          <Send className="h-4 w-4" aria-hidden />
          Gửi
        </Button>
      </form>

      {list.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-16 w-full rounded-lg" />
          <Skeleton className="h-16 w-full rounded-lg" />
        </div>
      ) : items.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">Chưa có bình luận nào. Hãy là người đầu tiên!</p>
      ) : (
        <ul className="space-y-2">
          {items.map((c: CommentDto) => {
            const canDelete = isAdmin || c.userId === me?.id;
            return (
              <li key={c.id} className="flex gap-2.5 rounded-xl border bg-card p-3">
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold uppercase text-primary"
                  aria-hidden
                >
                  {(c.authorName[0] ?? "?").toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm font-semibold">{c.authorName}</span>
                    <span className="text-[11px] text-muted-foreground">{formatDateTime(c.createdAt)}</span>
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-foreground/90">{c.content}</p>
                </div>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => void remove(c.id)}
                    disabled={deletingId === c.id}
                    aria-label="Xóa bình luận"
                    className="press-feedback h-8 shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
