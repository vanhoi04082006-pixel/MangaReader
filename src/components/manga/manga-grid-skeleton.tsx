"use client";

import { Skeleton } from "@/components/ui/skeleton";

// Skeleton grid truyện dùng chung (home + library). Trước đây nằm trong
// features/home/home-view.tsx và library import chéo feature — đã tách ra
// components dùng chung theo hướng dẫn kiến trúc.
export function MangaGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-4 min-[420px]:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="aspect-[2/3] rounded-xl" />
          <Skeleton className="h-3.5 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}
