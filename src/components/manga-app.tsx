"use client";

import { lazy, Suspense, useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ReaderAppShell } from "@/components/layout/reader-app-shell";
import { AdminAppShell } from "@/components/layout/admin-app-shell";
import { LoadingScreen } from "@/components/common/loading";
import { LoginView } from "@/features/auth/login-view";
import { RegisterView } from "@/features/auth/register-view";
import { HomeView } from "@/features/home/home-view";
import { LibraryView } from "@/features/library/library-view";
import { FavoritesView } from "@/features/favorites/favorites-view";
import { HistoryView } from "@/features/history/history-view";
import { ProfileView } from "@/features/profile/profile-view";
import { AppSettingsView } from "@/features/settings/app-settings-view";
import { StorageView } from "@/features/storage/storage-view";
import { MangaDetailView } from "@/features/manga/manga-detail-view";
import { UploadView } from "@/features/upload/upload-view";
import { ReaderView } from "@/features/reader/reader-view";
import { AdminDashboardView } from "@/features/admin/admin-dashboard";
import { AdminMangasView } from "@/features/admin/admin-mangas-view";
import { AdminMangaManageView } from "@/features/admin/admin-manga-manage-view";
import { AdminGenresView } from "@/features/admin/admin-genres-view";
import { AdminUsersView } from "@/features/admin/admin-users-view";
import { AdminSettingsView } from "@/features/admin/admin-settings-view";
import { useHashRoute, navigate } from "@/lib/client/hash-router";
import { getStoredProduct } from "@/components/layout/product-switcher";
import { AdminCinemaList } from "@/features/admin/admin-cinema-list";
import { AdminCinemaNew } from "@/features/admin/admin-cinema-new";
import { AdminCinemaManage } from "@/features/admin/admin-cinema-manage";
import { useAuthStore } from "@/store/auth-store";

// =============================================================
// MangaApp 2.0 — hai App Shell tách biệt:
//   READER: #/, /library, /favorites, /history, /profile,
//           /manga/:id, /reader/:mangaId/:chapterId (fullscreen)
//   ADMIN:  /admin, /admin/mangas, /admin/mangas/:id, /admin/upload,
//           /admin/genres, /admin/storage, /admin/settings
// Compat redirect giữ deep-link cũ: /dashboard→/admin,
//   /storage→/admin/storage, /upload→/admin/upload
// /settings giờ là trang Cài đặt ứng dụng thật (dùng chung Manga + Cinema).
// =============================================================

/** Redirect các route cũ sang route mới (giữ query). */
const COMPAT_REDIRECTS: Record<string, string> = {
  "/dashboard": "/admin",
  "/storage": "/admin/storage",
  "/upload": "/admin/upload",
};

function NotFoundView() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 text-center">
      <p className="text-lg font-semibold">Không tìm thấy trang</p>
      <a
        href="#/"
        className="text-sm text-primary underline-offset-4 hover:underline"
      >
        Về trang chủ
      </a>
    </div>
  );
}

/** Nội dung các route của READER shell. */
function ReaderRoutes({ segments }: { segments: string[] }) {
  const [first, second] = segments;
  switch (first) {
    case undefined:
    case "":
      return <HomeView />;
    case "library":
      return <LibraryView />;
    case "favorites":
      return <FavoritesView />;
    case "history":
      return <HistoryView />;
    case "profile":
      return <ProfileView />;
    case "settings":
      return <AppSettingsView />;
    case "manga":
      return second ? <MangaDetailView mangaId={second} /> : <NotFoundView />;
    default:
      return <NotFoundView />;
  }
}

/** Nội dung các route của ADMIN shell. */
function AdminRoutes({ segments }: { segments: string[] }) {
  const [, second, third] = segments;
  switch (second) {
    case undefined:
    case "":
      return <AdminDashboardView />;
    case "mangas":
      return third ? <AdminMangaManageView mangaId={third} /> : <AdminMangasView />;
    case "upload":
      return <UploadView />;
    case "genres":
      return <AdminGenresView />;
    case "storage":
      return <StorageView />;
    case "settings":
      return <AdminSettingsView />;
    case "users":
      return <AdminUsersView />;
    case "cinema":
      if (third === "new") return <AdminCinemaNew />;
      return third ? <AdminCinemaManage seriesId={third} /> : <AdminCinemaList />;
    default:
      return <NotFoundView />;
  }
}

// Cinema la chunk rieng (lazy) — khong tai khi chi doc manga (tach bundle theo yeu cau)
const CinemaRoutes = lazy(async () => {
  const m = await import("@/features/cinema/cinema-routes");
  return { default: m.CinemaRoutes };
});

function CinemaFallback() {
  return (
    <div className="cinema-scope flex min-h-screen items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted border-t-primary" aria-label="Đang tải Cinema" />
    </div>
  );
}

export function MangaApp() {
  const status = useAuthStore((s) => s.status);
  const isAdminAccount = useAuthStore((s) => s.isAdmin);
  const route = useHashRoute();
  const first = route.segments[0] ?? "";
  const isAdmin = first === "admin" && isAdminAccount;
  const isReader = first === "reader";

  // Compat redirect cho deep-link cũ (replace — không chồng history)
  useEffect(() => {
    const target = COMPAT_REDIRECTS[route.path];
    if (target) {
      const qs = route.query.toString();
      navigate(`${target}${qs ? `?${qs}` : ""}`, { replace: true });
    }
  }, [route.path, route.query]);

  // Quay lai khong gian san pham gan nhat (chi khi vao trang goc lan dau)
  const productRedirectDone = useRef(false);
  useEffect(() => {
    if (productRedirectDone.current) return;
    productRedirectDone.current = true;
    if ((first === "" || first === undefined) && getStoredProduct() === "cinema") {
      navigate("/cinema", { replace: true });
    }
    // Chi chay lan dau mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll về đầu khi đổi route (trừ reader — reader tự quản lý scroll)
  useEffect(() => {
    if (!isReader) window.scrollTo({ top: 0 });
  }, [route.path, isReader]);

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="flex flex-col items-center gap-4"
        >
          <img src="/logo.svg" alt="Tsundoku" className="h-16 w-16 rounded-2xl" />
          <div className="h-1 w-32 overflow-hidden rounded-full bg-muted">
            <motion.div
              className="h-full w-1/3 rounded-full bg-primary"
              animate={{ x: ["-100%", "300%"] }}
              transition={{ repeat: Infinity, duration: 1.2, ease: "easeInOut" }}
            />
          </div>
        </motion.div>
      </div>
    );
  }

  if (status === "unauthenticated") {
    return first === "register" ? <RegisterView /> : <LoginView />;
  }

  // Cinema: trai nghiem xem phim tach biet (chunk lazy rieng, shell/theme rieng)
  if (first === "cinema") {
    return (
      <Suspense fallback={<CinemaFallback />}>
        <CinemaRoutes segments={route.segments} />
      </Suspense>
    );
  }

  // Reader: fullscreen immersive, KHÔNG shell
  if (isReader) {
    const mangaId = route.segments[1];
    const chapterId = route.segments[2];
    if (mangaId && chapterId) {
      return <ReaderView mangaId={mangaId} chapterId={chapterId} />;
    }
  }

  // Admin App Shell — khu vực quản trị độc lập
  if (isAdmin) {
    return (
      <AdminAppShell>
        <AnimatePresence mode="wait">
          <motion.div
            key={route.segments.slice(0, 3).join("/") || "admin"}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            <AdminRoutes segments={route.segments} />
          </motion.div>
        </AnimatePresence>
      </AdminAppShell>
    );
  }

  // Reader App Shell — trải nghiệm đọc truyện
  return (
    <ReaderAppShell>
      <AnimatePresence mode="wait">
        <motion.div
          key={route.segments[0] ?? "home"}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
        >
          <ReaderRoutes segments={route.segments} />
        </motion.div>
      </AnimatePresence>
    </ReaderAppShell>
  );
}
