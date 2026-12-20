"use client";

// Quan ly nguoi dung (admin): danh sach tai khoan, cap/thu quyen admin,
// khoa/mo tai khoan. Khoa se dang xuat toan bo phien cua tai khoan do.

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, LockOpen, Search, ShieldCheck, ShieldOff, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { ErrorState } from "@/components/common/states";
import { api } from "@/lib/client/api";
import { useAuthStore } from "@/store/auth-store";
import { toastMutationError } from "@/hooks/queries";
import { formatDateTime, formatNumber } from "@/utils/format";
import { toast } from "sonner";

interface AdminAccount {
  id: string;
  email: string;
  display_name: string | null;
  role: "admin" | "user";
  is_blocked: boolean;
  created_at: string;
}

export function AdminUsersView() {
  const me = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("");
  const [pendingBlock, setPendingBlock] = useState<AdminAccount | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-users"],
    queryFn: () => api.get<{ items: AdminAccount[] }>("/api/admin/users"),
  });
  const items = data?.items ?? [];

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (u) => u.email.toLowerCase().includes(q) || (u.display_name ?? "").toLowerCase().includes(q)
    );
  }, [items, filter]);

  const stats = useMemo(
    () => ({
      total: items.length,
      admins: items.filter((u) => u.role === "admin").length,
      blocked: items.filter((u) => u.is_blocked).length,
    }),
    [items]
  );

  const patchAccount = async (acc: AdminAccount, body: { role?: "admin" | "user"; isBlocked?: boolean }, successMsg: string) => {
    setBusyId(acc.id);
    try {
      await api.patch(`/api/admin/users/${acc.id}`, body);
      toast.success(successMsg);
      await queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    } catch (err) {
      toastMutationError(err, "Cập nhật tài khoản thất bại.");
      throw err;
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Người dùng</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {formatNumber(stats.total)} tài khoản · {formatNumber(stats.admins)} quản trị viên · {formatNumber(stats.blocked)} bị khóa
        </p>
      </div>

      <div className="rounded-2xl border bg-card p-4 sm:p-5">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Tìm theo email hoặc tên…"
            className="h-9 rounded-full border-transparent bg-muted/70 pl-9 focus-visible:bg-background"
            aria-label="Tìm người dùng"
          />
        </div>

        <div className="mt-4 space-y-2">
          {isError ? (
            <ErrorState message="Không tải được danh sách người dùng." onRetry={() => void refetch()} />
          ) : isLoading ? (
            Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16 w-full rounded-xl" />)
          ) : filtered.length === 0 ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Users className="h-4 w-4" aria-hidden /> Không có tài khoản nào khớp.
            </p>
          ) : (
            filtered.map((acc) => {
              const isMe = acc.id === me?.id;
              const busy = busyId === acc.id;
              return (
                <div
                  key={acc.id}
                  className="flex flex-wrap items-center gap-3 rounded-xl border bg-background/60 p-3"
                >
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold uppercase text-primary"
                    aria-hidden
                  >
                    {(acc.email[0] ?? "?").toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {acc.email}
                      {isMe ? <span className="ml-2 text-xs font-medium text-primary">(Bạn)</span> : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Tham gia {formatDateTime(acc.created_at)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={acc.role === "admin" ? "default" : "secondary"} className="gap-1">
                      {acc.role === "admin" ? <ShieldCheck className="h-3 w-3" aria-hidden /> : null}
                      {acc.role === "admin" ? "Quản trị viên" : "Thành viên"}
                    </Badge>
                    {acc.is_blocked ? (
                      <Badge variant="destructive" className="gap-1">
                        <Lock className="h-3 w-3" aria-hidden /> Đã khóa
                      </Badge>
                    ) : null}
                  </div>
                  {!isMe && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void patchAccount(
                            acc,
                            { role: acc.role === "admin" ? "user" : "admin" },
                            acc.role === "admin" ? `Đã thu quyền admin của ${acc.email}.` : `Đã cấp quyền admin cho ${acc.email}.`
                          ).catch(() => undefined)
                        }
                      >
                        {acc.role === "admin" ? <ShieldOff className="h-4 w-4" aria-hidden /> : <ShieldCheck className="h-4 w-4" aria-hidden />}
                        {acc.role === "admin" ? "Thu quyền" : "Cấp admin"}
                      </Button>
                      <Button
                        size="sm"
                        variant={acc.is_blocked ? "outline" : "destructive"}
                        disabled={busy}
                        onClick={() => {
                          if (acc.is_blocked) {
                            void patchAccount(acc, { isBlocked: false }, `Đã mở khóa ${acc.email}.`).catch(() => undefined);
                          } else {
                            setPendingBlock(acc);
                          }
                        }}
                      >
                        {acc.is_blocked ? <LockOpen className="h-4 w-4" aria-hidden /> : <Lock className="h-4 w-4" aria-hidden />}
                        {acc.is_blocked ? "Mở khóa" : "Khóa"}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingBlock)}
        onOpenChange={(open) => { if (!open) setPendingBlock(null); }}
        title="Khóa tài khoản?"
        description={
          pendingBlock
            ? `${pendingBlock.email} sẽ bị đăng xuất khỏi mọi thiết bị và không đăng nhập được cho tới khi bạn mở khóa.`
            : ""
        }
        confirmLabel="Khóa tài khoản"
        destructive
        onConfirm={async () => {
          if (!pendingBlock) return;
          await patchAccount(pendingBlock, { isBlocked: true }, `Đã khóa ${pendingBlock.email}.`);
          setPendingBlock(null);
        }}
      />
    </div>
  );
}
