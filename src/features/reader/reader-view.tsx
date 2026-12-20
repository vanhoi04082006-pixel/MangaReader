"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  ChevronRight,
  Maximize2,
  Minimize2,
  Settings2,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { LoadingScreen } from "@/components/common/loading";
import { ErrorState } from "@/components/common/states";
import { VerticalReader } from "@/features/reader/vertical-reader";
import { PagedReader } from "@/features/reader/paged-reader";
import { ReaderSettingsPanel } from "@/features/reader/reader-settings-panel";
import { ChapterPicker } from "@/features/reader/chapter-picker";
import { useReaderPayload, useSaveProgress, useRefreshReader } from "@/hooks/queries";
import { useReaderStore } from "@/store/reader-store";
import { useAuthStore } from "@/store/auth-store";
import { goBack, navigate, replaceRouteSilently, useHashRoute } from "@/lib/client/hash-router";
import { cn } from "@/lib/utils";

interface ReaderViewProps {
  mangaId: string;
  chapterId: string;
}

const BG_CLASSES = {
  dark: "reader-bg-dark",
  black: "reader-bg-black",
  light: "reader-bg-light",
} as const;

// =============================================================
// READER 2.0 — trải nghiệm đọc immersive.
// - Top toolbar: thoát, tên truyện + chọn chương, cài đặt
// - Bottom toolbar: chương trước/sau, slider trang, nhập số trang
// - Chạm vùng giữa = ẩn/hiện toolbar (giữ hành vi cũ)
// - Giữ: virtualization, preload, save progress, keyboard, fullscreen
// =============================================================

export function ReaderView({ mangaId, chapterId }: ReaderViewProps) {
  const route = useHashRoute();
  const settings = useReaderStore();
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const { data: payload, isLoading, isError, error, refetch } = useReaderPayload(chapterId);
  const saveProgress = useSaveProgress();
  const { refresh } = useRefreshReader();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toolbarVisible, setToolbarVisible] = useState(false);
  const [finished, setFinished] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageDraft, setPageDraft] = useState("1");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);

  const pageInputRef = useRef<HTMLInputElement>(null);
  const lastSavedRef = useRef<{ chapterId: string; page: number; fraction: number } | null>(null);
  /** Tiến độ mới nhất đang xem — LUÔN kèm chapter binding phát sinh sự kiện. */
  const pendingRef = useRef<{
    mangaId: string;
    chapterId: string;
    page: number;
    fraction: number;
  } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const queryPage = parseInt(route.query.get("page") ?? "", 10);
  const initialPage =
    Number.isFinite(queryPage) && queryPage > 0 ? queryPage : (payload?.progress?.pageNumber ?? 1);

  // ---------- Toolbar: hiện/ẩn bằng tay (không tự ẩn gây phiền) ----------
  const showToolbar = useCallback(() => setToolbarVisible(true), []);
  const collapseToolbar = useCallback(() => setToolbarVisible(false), []);
  const toggleToolbar = useCallback(() => setToolbarVisible((v) => !v), []);
  const isToolbarVisible = toolbarVisible || settingsOpen;

  // ---------- Page state — reset khi đổi chương (derived state pattern) ----------
  const [loadedChapterId, setLoadedChapterId] = useState<string | null>(null);
  if (payload && loadedChapterId !== payload.chapter.id) {
    setLoadedChapterId(payload.chapter.id);
    const start =
      Number.isFinite(queryPage) && queryPage > 0 ? queryPage : payload.progress?.pageNumber ?? 1;
    setCurrentPage(Math.min(Math.max(1, start), Math.max(1, payload.pages.length)));
    setFinished(false);
  }

  // ---------- Save progress (throttle 3.5s) ----------
  // pendingRef LUÔN kèm chapter binding của sự kiện — chống lưu chéo tiến độ
  // giữa 2 chương khi chuyển nhanh (bug P0 đã sửa).
  const saveMutate = saveProgress.mutate;

  /** Ghi ?page= vào URL (replaceState) — chỉ khi vẫn đang ở ĐÚNG chương của
   *  tiến độ (tránh ghi số trang chương cũ vào URL chương mới khi flush lúc
   *  chuyển chương). F5/đăng nhập lại khôi phục đúng vị trí mới nhất. */
  const syncRoutePage = useCallback((chapterId: string, page: number) => {
    if (typeof window === "undefined") return;
    const raw = window.location.hash.replace(/^#/, "") || "/";
    const [path, queryString] = raw.split("?");
    const segs = path.split("/").filter(Boolean);
    if (segs[0] !== "reader" || segs[2] !== chapterId) return;
    const next = new URLSearchParams(queryString ?? "");
    const target = String(page);
    if ((next.get("page") ?? "") === target) return;
    next.set("page", target);
    const qs = next.toString();
    replaceRouteSilently(`#${path}${qs ? `?${qs}` : ""}`);
  }, []);

  const doSave = useCallback(
    (p: { mangaId: string; chapterId: string; page: number; fraction: number }) => {
      lastSavedRef.current = { chapterId: p.chapterId, page: p.page, fraction: p.fraction };
      saveMutate({
        mangaId: p.mangaId,
        chapterId: p.chapterId,
        pageNumber: p.page,
        scrollPosition: p.fraction,
      });
      syncRoutePage(p.chapterId, p.page);
    },
    [saveMutate, syncRoutePage]
  );

  // Binding hiện tại — cập nhật qua effect (không ghi ref trong render);
  // prop chapterId đổi TRƯỚC khi payload mới về nên binding luôn đúng khi
  // child report trang.
  const bindingRef = useRef({ mangaId, chapterId });
  useEffect(() => {
    bindingRef.current = { mangaId, chapterId };
  }, [mangaId, chapterId]);

  const onPageChange = useCallback(
    (page: number, fraction: number) => {
      setCurrentPage(page);
      const binding = bindingRef.current;
      const last = lastSavedRef.current;
      if (
        last &&
        last.chapterId === binding.chapterId &&
        last.page === page &&
        Math.abs(last.fraction - fraction) < 0.01
      ) {
        return;
      }
      pendingRef.current = {
        mangaId: binding.mangaId,
        chapterId: binding.chapterId,
        page,
        fraction,
      };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        const p = pendingRef.current;
        if (p) doSave(p);
      }, 3500);
    },
    [doSave]
  );

  // Lưu NGAY vị trí mới nhất đang xem (không phải vị trí đã lưu cuối cùng)
  const flush = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      const p = pendingRef.current;
      if (p) doSave(p);
    }
  }, [doSave]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [flush]);

  // Chuyển chương: flush NGAY tiến độ chương cũ (pending vẫn mang chapterId cũ,
  // không bao giờ ghi số trang của chương cũ vào chương mới)
  const prevChapterRef = useRef(chapterId);
  useEffect(() => {
    if (prevChapterRef.current !== chapterId) {
      prevChapterRef.current = chapterId;
      flush();
    }
  }, [chapterId, flush]);

  // ---------- Điều hướng ----------
  const goToChapter = useCallback(
    (nextChapterId: string) => {
      // replace: tránh chồng history entry — nút Thoát quay về trang chi tiết
      navigate(`/reader/${mangaId}/${nextChapterId}`, { replace: true });
    },
    [mangaId]
  );

  /** Đổi trang ở chế độ paged (cập nhật state + tiến độ). */
  const goToPage = useCallback(
    (page: number) => {
      if (!payload) return;
      const clamped = Math.min(Math.max(1, page), Math.max(1, payload.pages.length));
      onPageChange(clamped, (clamped - 1) / Math.max(1, payload.pages.length));
    },
    [payload, onPageChange]
  );

  /** Nhảy tới trang ở cả 2 chế độ đọc. */
  const jumpToPage = useCallback(
    (page: number) => {
      if (!payload) return;
      const total = Math.max(1, payload.pages.length);
      const target = Math.min(Math.max(1, Math.round(page)), total);
      if (settings.mode === "paged") {
        setCurrentPage(target);
        onPageChange(target, (target - 1) / total);
      } else {
        const el = document.querySelector(`[data-page-anchor="${target}"]`);
        if (el) (el as HTMLElement).scrollIntoView({ behavior: "smooth", block: "start" });
        else {
          const container =
            document.querySelector("[data-reader-scroll]") ??
            document.querySelector(".scrollbar-thin.overflow-y-auto");
          if (container) {
            const ratio = (target - 1) / total;
            (container as HTMLElement).scrollTop =
              ratio * ((container as HTMLElement).scrollHeight - (container as HTMLElement).clientHeight);
          }
        }
      }
      setPageDraft(String(target));
    },
    [payload, settings.mode, onPageChange]
  );

  // Đồng bộ ô nhập trang với trang hiện tại (trừ khi người dùng đang gõ)
  useEffect(() => {
    if (document.activeElement === pageInputRef.current) return;
    setPageDraft(String(Math.min(currentPage, Math.max(1, payload?.pages.length ?? 1))));
  }, [currentPage, payload?.pages.length]);

  const commitPageInput = useCallback(() => {
    const n = Number.parseInt(pageDraft, 10);
    if (!Number.isFinite(n)) {
      setPageDraft(String(currentPage));
      return;
    }
    jumpToPage(n);
  }, [pageDraft, currentPage, jumpToPage]);

  const goPrevChapter = useCallback(() => {
    if (payload?.prevChapter) goToChapter(payload.prevChapter.id);
  }, [payload, goToChapter]);

  const goNextChapter = useCallback(() => {
    if (payload?.nextChapter) goToChapter(payload.nextChapter.id);
  }, [payload, goToChapter]);

  const exitReader = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    goBack();
  }, []);

  // ---------- Fullscreen ----------
  useEffect(() => {
    setCanFullscreen(
      Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen)
    );
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  }, []);

  // ---------- Keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Chặn phím khi focus đang ở phần tử tương tác
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.tagName === "BUTTON" ||
          el.isContentEditable ||
          el.closest('[role="slider"]'))
      ) {
        return;
      }
      switch (e.key) {
        case "Escape":
          if (settingsOpen) setSettingsOpen(false);
          else exitReader();
          break;
        case "f":
        case "F":
          if (canFullscreen) {
            e.preventDefault();
            toggleFullscreen();
          }
          break;
        case "ArrowLeft":
          if (settings.mode === "paged" && payload) {
            e.preventDefault();
            const delta = settings.direction === "ltr" ? -1 : 1;
            goToPage(currentPage + delta);
          }
          break;
        case "ArrowRight":
          if (settings.mode === "paged" && payload) {
            e.preventDefault();
            const delta = settings.direction === "ltr" ? 1 : -1;
            goToPage(currentPage + delta);
          }
          break;
        case " ":
          if (settings.mode === "paged" && payload) {
            e.preventDefault();
            const delta = settings.direction === "ltr" ? 1 : -1;
            goToPage(currentPage + delta);
          }
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    settings.mode,
    settings.direction,
    settingsOpen,
    payload,
    exitReader,
    goToPage,
    currentPage,
    canFullscreen,
    toggleFullscreen,
  ]);

  // Chặn scroll body
  useEffect(() => {
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = original;
    };
  }, []);

  // Refetch ảnh lỗi — GIỚI HẠN 2 lần tự động/chương: mỗi refetch tạo
  // presigned URL mới (PageImage reset attempt) → object thật sự hỏng sẽ
  // lặp vô hạn. Manual retry (nút "Lấy URL mới") luôn được phép.
  const refreshBudgetRef = useRef({ chapterId: "", count: 0 });
  const onSourceError = useCallback(
    (manual?: boolean) => {
      const budget = refreshBudgetRef.current;
      if (budget.chapterId !== chapterId) {
        refreshBudgetRef.current = { chapterId, count: manual ? 0 : 1 };
        refresh(chapterId);
        return true;
      }
      if (!manual && budget.count >= 2) return false;
      refreshBudgetRef.current = { chapterId, count: manual ? budget.count : budget.count + 1 };
      refresh(chapterId);
      return true;
    },
    [refresh, chapterId]
  );

  // ---------- Render ----------

  if (isLoading) {
    return (
      <div className={cn("fixed inset-0 z-50", BG_CLASSES[settings.background])}>
        <LoadingScreen label="Đang chuẩn bị chương…" />
      </div>
    );
  }

  if (isError || !payload) {
    return (
      <div className={cn("fixed inset-0 z-50 p-6", BG_CLASSES[settings.background])}>
        <div className="mx-auto max-w-lg pt-24">
          <ErrorState
            title="Không mở được chương"
            message={(error as Error)?.message ?? "Chương có thể đã bị xóa hoặc phiên đăng nhập hết hạn."}
            onRetry={() => void refetch()}
          />
          <div className="mt-4 flex justify-center gap-2">
            <Button variant="outline" onClick={exitReader} className="gap-2 rounded-full">
              <X className="h-4 w-4" aria-hidden />
              Thoát
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const pageCount = payload.pages.length;
  if (pageCount === 0) {
    return (
      <div className={cn("fixed inset-0 z-50 p-6", BG_CLASSES[settings.background])}>
        <div className="mx-auto max-w-lg pt-24 text-center">
          <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" aria-hidden />
          <h2 className="mt-4 text-lg font-bold">Chương chưa có trang</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Hãy upload ảnh cho chương {payload.chapter.chapterNumber} trước khi đọc.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            {isAdmin && (
              <Button
                className="gap-2 rounded-full"
                onClick={() => navigate(`/admin/upload?manga=${mangaId}&chapter=${chapterId}`)}
              >
                Upload trang
              </Button>
            )}
            <Button variant="outline" onClick={exitReader} className="gap-2 rounded-full">
              <X className="h-4 w-4" aria-hidden />
              Thoát
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const hasPrev = Boolean(payload.prevChapter);
  const hasNext = Boolean(payload.nextChapter);

  return (
    <div className={cn("fixed inset-0 z-50 flex flex-col", BG_CLASSES[settings.background])}>
      {/* Vùng đọc */}
      <div className="relative flex-1 overflow-hidden">
        {settings.mode === "vertical" ? (
          <VerticalReader
            payload={payload}
            gap={settings.pageGap}
            initialPage={initialPage}
            onCurrentPageChange={onPageChange}
            onSourceError={onSourceError}
            onFinished={() => setFinished(true)}
            onNextChapter={goNextChapter}
            onToggleToolbar={toggleToolbar}
            finished={finished}
          />
        ) : (
          <PagedReader
            payload={payload}
            fit={settings.fit}
            direction={settings.direction}
            preloadCount={settings.preloadCount}
            current={currentPage}
            onChangePage={(p) => onPageChange(p, (p - 1) / Math.max(1, pageCount))}
            onSourceError={onSourceError}
            onRequestNextChapter={goNextChapter}
            onToggleToolbar={toggleToolbar}
          />
        )}
      </div>

      {/* ---------- TOP TOOLBAR ---------- */}
      <AnimatePresence>
        {isToolbarVisible && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.18 }}
            className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center px-2 pt-safe sm:px-3"
          >
            <div className="pointer-events-auto flex w-full max-w-2xl items-center gap-0.5 rounded-2xl border border-border/70 bg-background/90 p-1.5 shadow-lg backdrop-blur-md">
              <Button
                variant="ghost"
                size="icon"
                className="h-10 w-10 shrink-0 text-foreground/85 sm:h-9 sm:w-9"
                onClick={exitReader}
                aria-label="Thoát trình đọc"
                title="Thoát"
              >
                <X className="h-4.5 w-4.5" aria-hidden />
              </Button>

              {/* Tên truyện + chương (desktop: mở chapter picker) */}
              <ChapterPicker mangaId={mangaId} currentChapterId={chapterId} onPick={goToChapter}>
                <button className="flex min-w-0 items-center gap-1.5 rounded-xl px-2 py-1.5 text-left text-sm font-semibold transition-colors hover:bg-accent sm:gap-2 sm:px-3">
                  <span className="max-w-24 truncate text-muted-foreground sm:max-w-36">
                    {payload.manga.title}
                  </span>
                  <span className="shrink-0 rounded-md bg-primary/15 px-1.5 py-0.5 font-mono text-xs font-bold text-primary">
                    Ch. {payload.chapter.chapterNumber}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 rotate-90 opacity-50" aria-hidden />
                </button>
              </ChapterPicker>

              <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
                {canFullscreen && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-10 w-10 text-foreground/85 sm:h-9 sm:w-9"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? "Thoát toàn màn hình" : "Vào toàn màn hình"}
                    title={isFullscreen ? "Thoát toàn màn hình (F)" : "Toàn màn hình (F)"}
                  >
                    {isFullscreen ? (
                      <Minimize2 className="h-4.5 w-4.5" aria-hidden />
                    ) : (
                      <Maximize2 className="h-4.5 w-4.5" aria-hidden />
                    )}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 text-foreground/85 sm:h-9 sm:w-9"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="Cài đặt đọc"
                  title="Cài đặt đọc"
                >
                  <Settings2 className="h-4.5 w-4.5" aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 text-foreground/85 sm:h-9 sm:w-9"
                  onClick={collapseToolbar}
                  aria-label="Thu gọn thanh công cụ"
                  title="Thu gọn"
                >
                  <BookOpen className="h-4.5 w-4.5" aria-hidden />
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ---------- BOTTOM TOOLBAR ---------- */}
      <AnimatePresence>
        {isToolbarVisible && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.18 }}
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center px-2 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:px-3"
          >
            <div className="pointer-events-auto flex w-full max-w-2xl flex-col gap-1 rounded-2xl border border-border/70 bg-background/90 p-2 shadow-lg backdrop-blur-md">
              {/* Hàng 1: chương trước/sau + slider + nhập trang */}
              <div className="flex w-full items-center gap-1 sm:gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 shrink-0 text-foreground/85 sm:h-9 sm:w-9"
                  onClick={goPrevChapter}
                  disabled={!hasPrev}
                  aria-label={`Chương trước${payload.prevChapter ? ` (${payload.prevChapter.chapterNumber})` : ""}`}
                  title="Chương trước"
                >
                  <SkipBack className="h-4.5 w-4.5" aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 shrink-0 text-foreground/85 sm:h-9 sm:w-9"
                  onClick={goNextChapter}
                  disabled={!hasNext}
                  aria-label={`Chương sau${payload.nextChapter ? ` (${payload.nextChapter.chapterNumber})` : ""}`}
                  title="Chương sau"
                >
                  <SkipForward className="h-4.5 w-4.5" aria-hidden />
                </Button>

                <div className="flex min-w-0 flex-1 items-center gap-2 px-1 sm:gap-3">
                  <input
                    ref={pageInputRef}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={pageDraft}
                    onChange={(e) => setPageDraft(e.target.value.replace(/\D/g, ""))}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={commitPageInput}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.blur();
                      } else if (e.key === "Escape") {
                        setPageDraft(String(currentPage));
                        e.currentTarget.blur();
                      }
                    }}
                    aria-label={`Trang hiện tại, tổng ${pageCount} trang`}
                    title="Nhập số trang rồi Enter để chuyển"
                    className="no-zoom-input h-9 w-12 shrink-0 rounded-lg border border-input bg-background/60 px-1 text-center font-mono text-xs font-semibold tabular-nums outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
                  />
                  <Slider
                    value={[Math.min(currentPage, pageCount)]}
                    min={1}
                    max={pageCount}
                    step={1}
                    onValueChange={([v]) => jumpToPage(v)}
                    className="min-w-0 flex-1"
                    aria-label="Chuyển trang"
                  />
                  <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-muted-foreground">
                    {Math.min(currentPage, pageCount)}/{pageCount}
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Nút sách nổi: bấm vào mới mở toolbar — không tự hiện lại */}
      <AnimatePresence>
        {!isToolbarVisible && (
          <motion.button
            initial={{ opacity: 0, scale: 0.6, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.6, y: 12 }}
            whileTap={{ scale: 0.88 }}
            transition={{ type: "spring", stiffness: 420, damping: 24 }}
            className="absolute bottom-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+0.75rem))] right-4 z-10 flex h-12 w-12 items-center justify-center rounded-full border border-primary/35 bg-background/90 text-primary shadow-lg backdrop-blur-md transition-colors hover:text-foreground"
            onClick={showToolbar}
            aria-label="Mở thanh công cụ"
            title="Mở thanh công cụ"
          >
            <BookOpen className="h-5 w-5" aria-hidden />
          </motion.button>
        )}
      </AnimatePresence>

      <ReaderSettingsPanel open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
