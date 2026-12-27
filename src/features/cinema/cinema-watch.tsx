"use client";

// Cinema Watch — trinh phat tu xay tren HTML5 <video> (khong them thu vien lon):
// play/pause, seek, volume, speed, fullscreen, PiP, phim tat, double-tap seek mobile,
// tu luu tien do xem (throttle 10s + khi dung/ra khoi trang), tu dong tap tiep theo tuy chon.

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  ChevronLeft,
  Lock,
  LockOpen,
  ChevronRight,
  Loader2,
  Maximize,
  Pause,
  PictureInPicture2,
  Play,
  Minimize,
  RotateCcw,
  RotateCw,
  Settings,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common/states";
import { api } from "@/lib/client/api";
import { navigate } from "@/lib/client/hash-router";
import { useVideoSeriesDetail } from "@/hooks/queries";
import { ThumbImage, episodeLabel, formatDuration } from "@/features/cinema/cinema-shared";
import type { PlaybackDto } from "@/types";
import { cn } from "@/lib/utils";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function CinemaWatch({ seriesId, episodeId }: { seriesId: string; episodeId: string }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const hideTimer = useRef<number | null>(null);
  const resumedRef = useRef(false);
  const saveTimer = useRef<number | null>(null);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [locked, setLocked] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [autoNext, setAutoNext] = useState(() => {
    try { return localStorage.getItem("mr-cinema-autonext") === "1"; } catch { return false; }
  });

  const playback = useQuery<PlaybackDto>({
    queryKey: ["video-playback", episodeId],
    queryFn: () => api.get<PlaybackDto>(`/api/video/episodes/${episodeId}/playback`),
  });
  const detail = useVideoSeriesDetail(seriesId);
  const data = playback.data;

  const saveProgress = useCallback(async (pos?: number, dur?: number) => {
    const v = videoRef.current;
    const position = pos ?? v?.currentTime ?? 0;
    const total = dur ?? v?.duration ?? duration;
    if (!position || !total) return;
    try {
      await api.put("/api/video/progress", {
        seriesId, episodeId, positionSec: position, durationSec: total,
      });
    } catch {
      // Luu tien do loi am tham — khien bao o lan luu ke
    }
  }, [seriesId, episodeId, duration]);

  // Resume 1 lan khi co metadata
  useEffect(() => {
    const v = videoRef.current;
    if (!v || resumedRef.current || !data) return;
    const onMeta = () => {
      if (!resumedRef.current && data.resumePositionSec > 5 && v.duration - data.resumePositionSec > 5) {
        v.currentTime = data.resumePositionSec;
      }
      resumedRef.current = true;
      setDuration(v.duration || 0);
    };
    v.addEventListener("loadedmetadata", onMeta);
    return () => v.removeEventListener("loadedmetadata", onMeta);
  }, [data]);

  // Luu tien do dinh ky khi dang phat + khi dung/unmount
  useEffect(() => {
    if (!playing) return;
    saveTimer.current = window.setInterval(() => { void saveProgress(); }, 10_000);
    return () => { if (saveTimer.current) window.clearInterval(saveTimer.current); };
  }, [playing, saveProgress]);

  useEffect(() => {
    return () => {
      void saveProgress();
    };
  }, [episodeId]);

  const pokeControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControlsVisible(false), 3000);
  }, []);

  useEffect(() => {
    if (playing) pokeControls();
  }, [playing, pokeControls]);

  const togglePlay = useCallback(() => {
    if (locked) return;
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { void v.play().catch(() => undefined); }
    else { v.pause(); void saveProgress(); }
  }, [saveProgress, locked]);

  const seekBy = useCallback((delta: number) => {
    if (locked) return;
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.min(v.duration, Math.max(0, v.currentTime + delta));
  }, [locked]);

  const goNext = useCallback(() => {
    if (data?.nextEpisodeId) navigate(`/cinema/watch/${seriesId}/${data.nextEpisodeId}`);
  }, [data, seriesId]);
  const goPrev = useCallback(() => {
    if (data?.prevEpisodeId) navigate(`/cinema/watch/${seriesId}/${data.prevEpisodeId}`);
  }, [data, seriesId]);

  const toggleFullscreen = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      try { (screen.orientation as any)?.unlock?.(); } catch {}
      return;
    }
    const lockLandscape = () => {
      try {
        const p = (screen.orientation as any)?.lock?.("landscape") as Promise<void> | undefined;
        if (p?.catch) p.catch(() => undefined);
      } catch {}
    };
    try {
      const r = wrap.requestFullscreen() as unknown as Promise<void> | undefined;
      if (r?.then) r.then(lockLandscape).catch(() => undefined);
      else lockLandscape();
    } catch {}
  }, []);

  // Dong bo icon nut phong to voi trang thai thuc te (ke ca khi thoat bang Esc)
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (fs) pokeControls();
      else {
        try { (screen.orientation as any)?.unlock?.(); } catch {}
        setLocked(false);
        setShowSettings(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [pokeControls]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (locked) return;
      const v = videoRef.current;
      if (!v) return;
      switch (e.key.toLowerCase()) {
        case " ":
        case "k":
          e.preventDefault(); togglePlay(); break;
        case "arrowright": seekBy(10); break;
        case "arrowleft": seekBy(-10); break;
        case "arrowup": e.preventDefault(); v.volume = Math.min(1, v.volume + 0.1); setVolume(v.volume); setMuted(false); break;
        case "arrowdown": e.preventDefault(); v.volume = Math.max(0, v.volume - 0.1); setVolume(v.volume); break;
        case "m": v.muted = !v.muted; setMuted(v.muted); break;
        case "f": toggleFullscreen(); break;
        case "n": goNext(); break;
        case "p": goPrev(); break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, seekBy, goNext, goPrev]);

  const togglePip = async () => {
    const v = videoRef.current as any;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (v?.requestPictureInPicture) await v.requestPictureInPicture();
    } catch {}
  };

  if (playback.isError) {
    return <ErrorState message="Không tải được nguồn phát của tập này." onRetry={() => void playback.refetch()} />;
  }
  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="aspect-video w-full rounded-xl" />
        <Skeleton className="h-6 w-1/3" />
      </div>
    );
  }

  const episodes = (detail.data?.episodes ?? []).filter((e) => e.processingStatus === "READY");

  return (
    <div className="space-y-5">
      <button type="button" onClick={() => navigate(`/cinema/series/${seriesId}`)} className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ChevronLeft className="h-4 w-4" aria-hidden /> Về chi tiết phim
      </button>

      {/* min-w-0: item cua grid mac dinh co min-width:auto -> hang nut dieu khien
          (khong xuong dong) day cot rong hon man hinh (390 -> 435px), lam cat nut
          toan man hinh / "Tu dong tap tiep" / "Dang xem" tren dien thoai. */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <div
            ref={wrapRef}
            className={cn(
              "group relative aspect-video overflow-hidden bg-black",
              // Mobile: player tran canh man hinh (bo padding cua shell); desktop bo goc tron nhu cu
              isFullscreen ? "rounded-none" : "-mx-3 rounded-none sm:mx-0 sm:rounded-xl",
              (!controlsVisible || locked) && playing && "cursor-none"
            )}
            onMouseMove={pokeControls}
            onTouchStart={pokeControls}
            onDoubleClick={() => {
              if (locked) return;
              // Tren mobile double-tap la thao tac tua ±10s — chi phong to bang double-click tren desktop
              if (window.matchMedia("(max-width: 1023px)").matches) return;
              toggleFullscreen();
            }}
          >
            <video
              ref={videoRef}
              src={data.url}
              className="h-full w-full"
              playsInline
              preload="metadata"
              onPlay={() => setPlaying(true)}
              onPause={() => { setPlaying(false); void saveProgress(); }}
              onWaiting={() => setBuffering(true)}
              onPlaying={() => setBuffering(false)}
              onCanPlay={() => setBuffering(false)}
              onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
              onEnded={() => {
                void saveProgress(undefined, undefined);
                if (autoNext && data.nextEpisodeId) navigate(`/cinema/watch/${seriesId}/${data.nextEpisodeId}`);
              }}
              onError={() => setVideoError(true)}
              onClick={togglePlay}
            />

            {/* Vung cham truot tren mobile: trai/phai tua 10s */}
            <button
              type="button" aria-label="Tua lại 10 giây" className={cn("absolute inset-y-0 left-0 w-1/3 lg:hidden", locked && "pointer-events-none")}
              onDoubleClick={() => seekBy(-10)}
            />
            <button
              type="button" aria-label="Tua tới 10 giây" className={cn("absolute inset-y-0 right-0 w-1/3 lg:hidden", locked && "pointer-events-none")}
              onDoubleClick={() => seekBy(10)}
            />

            {buffering && !videoError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-live="polite">
                <Loader2 className="h-10 w-10 animate-spin text-white/90" aria-hidden />
                <span className="sr-only">Đang tải video…</span>
              </div>
            )}

            {videoError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 text-center">
                <p className="text-sm font-medium text-white">Không phát được video này.</p>
                <Button size="sm" onClick={() => { setVideoError(false); void playback.refetch(); }}>
                  Thử lại
                </Button>
              </div>
            )}

            {!playing && !buffering && !videoError && !locked && (
              <button
                type="button"
                onClick={togglePlay}
                aria-label="Phát video"
                className="absolute inset-0 flex items-center justify-center"
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/90 text-primary-foreground shadow-lg transition-transform hover:scale-105">
                  <Play className="ml-1 h-7 w-7 fill-current" aria-hidden />
                </span>
              </button>
            )}

            {/* Khoa man hinh: cham nut o khoe de an moi thao tac; chi con nut mo khoa */}
            {locked || controlsVisible || !playing ? (
              <button
                type="button"
                onClick={() => {
                  if (locked) { setLocked(false); pokeControls(); }
                  else { setLocked(true); setShowSettings(false); }
                }}
                aria-label={locked ? "Mở khóa màn hình" : "Khóa màn hình"}
                title={locked ? "Mở khóa màn hình" : "Khóa màn hình"}
                className={cn(
                  "absolute left-3 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/55 p-2.5 text-white backdrop-blur-sm transition-opacity hover:bg-black/75",
                  locked ? "opacity-70 hover:opacity-100" : "opacity-100"
                )}
              >
                {locked ? <LockOpen className="h-5 w-5" aria-hidden /> : <Lock className="h-5 w-5" aria-hidden />}
              </button>
            ) : null}

            {/* Thanh dieu khien: thanh tien trinh sat mep duoi video, hang nut o duoi — nut nao cung thay tren mobile */}
            <div
              className={cn(
                // pointer-events-none: lop gradient trong suot KHONG duoc chan cu cham
                // (loi: bam nut phat to giua video khong an vi lop nay phu len);
                // cac nut that ben trong bat lai bang pointer-events-auto.
                "pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pb-2 pt-12 transition-opacity duration-200",
                !locked && (controlsVisible || !playing) ? "opacity-100" : "opacity-0"
              )}
            >
              <input
                type="range" min={0} max={duration || 0} step={0.1} value={current}
                onChange={(e) => {
                  const v = videoRef.current;
                  if (!v) return;
                  v.currentTime = Number(e.target.value);
                  setCurrent(v.currentTime);
                }}
                aria-label="Tua video"
                className="pointer-events-auto h-1.5 w-full cursor-pointer accent-primary"
              />
              <div className="pointer-events-auto mt-1 flex items-center gap-1 text-white">
                <button type="button" onClick={togglePlay} aria-label={playing ? "Tạm dừng" : "Phát"} className="shrink-0 rounded-md p-2 hover:bg-white/15">
                  {playing ? <Pause className="h-5 w-5 fill-current" aria-hidden /> : <Play className="h-5 w-5 fill-current" aria-hidden />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const v = videoRef.current;
                    if (!v) return;
                    v.muted = !v.muted;
                    setMuted(v.muted);
                  }}
                  aria-label={muted ? "Bật tiếng" : "Tắt tiếng"}
                  className="shrink-0 rounded-md p-2 hover:bg-white/15"
                >
                  {muted || volume === 0 ? <VolumeX className="h-5 w-5" aria-hidden /> : <Volume2 className="h-5 w-5" aria-hidden />}
                </button>
                <input
                  type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume}
                  onChange={(e) => {
                    const v = videoRef.current;
                    if (!v) return;
                    const val = Number(e.target.value);
                    v.volume = val;
                    v.muted = val === 0;
                    setVolume(val);
                    setMuted(val === 0);
                  }}
                  aria-label="Âm lượng"
                  className="hidden w-20 shrink-0 accent-primary sm:block"
                />
                <span className="min-w-0 truncate text-xs tabular-nums">
                  {formatDuration(current) || "0:00"} / {formatDuration(duration || data.durationSec || 0)}
                </span>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <button type="button" onClick={goPrev} disabled={!data.prevEpisodeId} aria-label="Tập trước" className="hidden shrink-0 rounded-md p-2 hover:bg-white/15 disabled:opacity-35 sm:block">
                    <ChevronLeft className="h-5 w-5" aria-hidden />
                  </button>
                  <button type="button" onClick={goNext} disabled={!data.nextEpisodeId} aria-label="Tập tiếp" className="hidden shrink-0 rounded-md p-2 hover:bg-white/15 disabled:opacity-35 sm:block">
                    <ChevronRight className="h-5 w-5" aria-hidden />
                  </button>
                  <button type="button" onClick={() => seekBy(-10)} aria-label="Tua lại 10 giây" className="shrink-0 rounded-md p-2 hover:bg-white/15">
                    <RotateCcw className="h-5 w-5" aria-hidden />
                  </button>
                  <button type="button" onClick={() => seekBy(10)} aria-label="Tua tới 10 giây" className="shrink-0 rounded-md p-2 hover:bg-white/15">
                    <RotateCw className="h-5 w-5" aria-hidden />
                  </button>
                  <button type="button" onClick={togglePip} aria-label="Picture-in-picture" className="hidden shrink-0 rounded-md p-2 hover:bg-white/15 sm:block">
                    <PictureInPicture2 className="h-5 w-5" aria-hidden />
                  </button>
                  <div className="relative shrink-0">
                    <button type="button" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings} aria-label="Cài đặt phát" className="rounded-md p-2 hover:bg-white/15">
                      <Settings className="h-5 w-5" aria-hidden />
                    </button>
                    {showSettings ? (
                      <div className="absolute bottom-full right-0 mb-2 w-48 rounded-xl border border-white/15 bg-black/95 p-2 shadow-2xl">
                        <p className="px-2 pb-1 pt-1 text-[11px] font-bold uppercase tracking-wider text-white/60">Tốc độ phát</p>
                        {SPEEDS.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => {
                              setRate(s);
                              if (videoRef.current) videoRef.current.playbackRate = s;
                              setShowSettings(false);
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-white/10"
                          >
                            <span className="flex w-4 justify-center">{rate === s ? <Check className="h-4 w-4 text-primary" aria-hidden /> : null}</span>
                            <span className={rate === s ? "font-semibold text-primary" : ""}>{s === 1 ? "Bình thường" : s + "x"}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <button type="button" onClick={toggleFullscreen} aria-label={isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"} title={isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"} className="shrink-0 rounded-md bg-white/10 p-2 hover:bg-white/20">
                    {isFullscreen ? <Minimize className="h-5 w-5" aria-hidden /> : <Maximize className="h-5 w-5" aria-hidden />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight">
                {episodeLabel(data.episodeNumber, data.title, data.seriesTitle)}
              </h1>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={autoNext}
                onChange={(e) => {
                  setAutoNext(e.target.checked);
                  try { localStorage.setItem("mr-cinema-autonext", e.target.checked ? "1" : "0"); } catch {}
                }}
                className="h-4 w-4 accent-primary"
              />
              Tự động tập tiếp
            </label>
          </div>
        </div>

        {/* Danh sach tap */}
        <aside className="min-h-0 min-w-0" aria-label="Danh sách tập">
          <h2 className="mb-3 text-base font-bold tracking-tight">Danh sách tập</h2>
          <div className="max-h-[480px] space-y-2 overflow-y-auto pr-1 xl:max-h-[calc(100vh-240px)]">
            {episodes.map((e) => {
              const isCurrent = e.id === episodeId;
              return (
                <a
                  key={e.id}
                  href={`#/cinema/watch/${seriesId}/${e.id}`}
                  aria-current={isCurrent ? "true" : undefined}
                  className={cn(
                    "flex items-center gap-3 rounded-lg border p-2 transition-colors",
                    isCurrent ? "border-primary/60 bg-accent" : "border-border bg-card hover:border-primary/40"
                  )}
                >
                  <span className="relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-black">
                    {e.thumbnailUrl ? (
                      <ThumbImage src={e.thumbnailUrl} />
                    ) : (
                      <span className="flex h-full items-center justify-center text-[10px] text-muted-foreground">Tập {e.episodeNumber}</span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    {/* Dong 1: "<Ten bo> - Tap N"; dong 2: ten rieng (neu co) + thoi luong — gon tren mobile */}
                    <span className="block truncate text-sm font-semibold">
                      {e.seasonNumber > 1 ? `S${e.seasonNumber} · ` : ""}
                      {e.seriesTitle?.trim() ? `${e.seriesTitle.trim()} - Tập ${e.episodeNumber}` : `Tập ${e.episodeNumber}`}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {e.title?.trim() && e.title.trim().toLowerCase() !== `tập ${e.episodeNumber}` ? (
                        <>
                          {e.title.trim()}
                          {e.durationSec ? ` · ${formatDuration(e.durationSec)}` : ""}
                        </>
                      ) : (
                        e.durationSec ? formatDuration(e.durationSec) : ""
                      )}
                    </span>
                  </span>
                  {isCurrent && <span className="shrink-0 text-xs font-bold text-primary">Đang xem</span>}
                </a>
              );
            })}
            {episodes.length === 0 && <p className="text-sm text-muted-foreground">Chưa có tập sẵn sàng.</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}
