"use client";

// Cinema router (lazy chunk rieng): #/cinema, /library, /series/:id, /watch/:seriesId/:episodeId, /favorites, /history
// Tach biet hoan toan khoi Manga ReaderRoutes — chi dung chung CinemaShell + session.

import { lazy, Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { CinemaShell } from "@/features/cinema/cinema-shell";
import { CinemaHome } from "@/features/cinema/cinema-home";
import { CinemaLibrary } from "@/features/cinema/cinema-library";
import { CinemaDetail } from "@/features/cinema/cinema-detail";
import { CinemaAccount, CinemaFavorites, CinemaHistory } from "@/features/cinema/cinema-user";

const CinemaWatch = lazy(async () => {
  const m = await import("@/features/cinema/cinema-watch");
  return { default: m.CinemaWatch };
});

function NotFound() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center">
      <p className="text-lg font-semibold">Không tìm thấy trang Cinema</p>
      <a href="#/cinema" className="text-sm text-primary underline-offset-4 hover:underline">
        Về trang chủ Cinema
      </a>
    </div>
  );
}

export function CinemaRoutes({ segments }: { segments: string[] }) {
  const [, second, third, fourth] = segments;
  let content: React.ReactNode;
  switch (second) {
    case undefined:
    case "":
      content = <CinemaHome />;
      break;
    case "library":
      content = <CinemaLibrary />;
      break;
    case "favorites":
      content = <CinemaFavorites />;
      break;
    case "history":
      content = <CinemaHistory />;
      break;
    case "account":
      content = <CinemaAccount />;
      break;
    case "series":
      content = third ? <CinemaDetail seriesId={third} /> : <NotFound />;
      break;
    case "watch":
      content =
        third && fourth ? (
          <Suspense fallback={<Skeleton className="aspect-video w-full rounded-xl" />}>
            <CinemaWatch seriesId={third} episodeId={fourth} />
          </Suspense>
        ) : (
          <NotFound />
        );
      break;
    default:
      content = <NotFound />;
  }
  return <CinemaShell>{content}</CinemaShell>;
}
