"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Eye, EyeOff, Loader2, LockKeyhole, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthStore } from "@/store/auth-store";
import { ApiClientError } from "@/lib/client/api";
import { navigate } from "@/lib/client/hash-router";

/**
 * Đăng nhập — tối giản, cao cấp, responsive.
 * Nền tảng nhiều người dùng: có liên kết sang trang Đăng ký.
 */
export function LoginView() {
  const login = useAuthStore((s) => s.login);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email.trim(), password);
      // Dang o trang dang nhap/dang ky thi ve trang chu sau khi vao
      const path = window.location.hash.replace(/^#/, "").split("?")[0];
      if (path === "/login" || path === "/register") navigate("/", { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Không kết nối được máy chủ. Vui lòng thử lại."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-background px-4">
      {/* Backdrop trang trí — dải màu tinh tế từ bìa truyện */}
      <div aria-hidden className="absolute inset-0">
        <div className="absolute inset-x-0 top-0 h-[45vh] overflow-hidden">
          <img src="/login-bg.png" alt="" className="h-full w-full object-cover opacity-25 dark:opacity-20" />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent via-background/40 to-background" />
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: "easeOut" }}
        className="relative z-10 w-full max-w-sm"
      >
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <motion.img
            src="/mascots/badge.png"
            alt=""
            aria-hidden
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            className="h-16 w-16 rounded-2xl border border-primary/25 shadow-lg"
          />
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Tsundoku</h1>
            <p className="mt-1 text-sm text-muted-foreground">Đọc truyện & xem phim</p>
          </div>
        </div>

        <form
          onSubmit={onSubmit}
          className="space-y-4 rounded-2xl border bg-card/90 p-6 shadow-xl backdrop-blur-md"
        >
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <div className="relative">
              <Mail
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="ban@email.com"
                className="pl-9"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">Mật khẩu</Label>
            </div>
            <div className="relative">
              <LockKeyhole
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="••••••••"
                className="pl-9 pr-10"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              >
                {showPassword ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
              </button>
            </div>
          </div>

          {error && (
            <motion.p
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              role="alert"
            >
              {error}
            </motion.p>
          )}

          <Button
            type="submit"
            className="h-11 w-full rounded-full text-[15px] font-semibold"
            disabled={loading}
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Đang đăng nhập…
              </>
            ) : (
              "Đăng nhập"
            )}
          </Button>

          <p className="pt-1 text-center text-xs text-muted-foreground">
            Chưa có tài khoản?{" "}
            <button
              type="button"
              onClick={() => navigate("/register")}
              className="font-semibold text-primary hover:underline"
            >
              Đăng ký ngay
            </button>
          </p>
        </form>
      </motion.div>
    </div>
  );
}
