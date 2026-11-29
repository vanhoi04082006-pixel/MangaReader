"use client";

import { useMemo, useState } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, ListOrdered } from "lucide-react";
import { useChapters } from "@/hooks/queries";
import { naturalCompare } from "@/utils/natural-sort";
import { cn } from "@/lib/utils";

interface ChapterPickerProps {
  mangaId: string;
  currentChapterId: string;
  onPick: (chapterId: string) => void;
  /** Nội dung trigger (desktop popover) */
  children: React.ReactNode;
}

/**
 * Chọn chương — Popover (desktop) / Bottom sheet (mobile).
 * Danh sách phân trang 200 chương/trang — truyện dài không lag.
 */
function ChapterList({
  mangaId,
  currentChapterId,
  onPick,
  onClose,
}: {
  mangaId: string;
  currentChapterId: string;
  onPick: (chapterId: string) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState(1);
  const { data } = useChapters(mangaId, "asc", page, 200);

  const chapters = useMemo(
    () =>
      [...(data?.items ?? [])].sort((a, b) => naturalCompare(a.chapterNumber, b.chapterNumber)),
    [data]
  );

  const totalPages = data?.totalPages ?? 1;
  const total = data?.total ?? 0;

  return (
    <div className="flex flex-col">
      <div
        className="scrollbar-thin max-h-[60dvh] overflow-y-auto p-1.5"
        role="listbox"
        aria-label="Danh sách chương"
      >
        {chapters.map((c) => {
          const active = c.id === currentChapterId;
          return (
            <button
              key={c.id}
              role="option"
              aria-selected={active}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent",
                active && "bg-primary/10 font-semibold text-primary"
              )}
              onClick={() => {
                onClose();
                if (c.id !== currentChapterId) onPick(c.id);
              }}
            >
              <span className="w-12 shrink-0 font-mono text-xs">{c.chapterNumber}</span>
              <span className="min-w-0 flex-1 truncate">{c.title ?? ""}</span>
              <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                {c.pageCount} tr.
              </span>
            </button>
          );
        })}
        {(total) > 0 && chapters.length === 0 && (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            Trang này không có chương.
          </p>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 border-t px-2.5 py-1.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label="Trang danh sách chương trước"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {page}/{totalPages} · {total.toLocaleString("vi-VN")} chương
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label="Trang danh sách chương sau"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      )}
    </div>
  );
}

export function ChapterPicker({ mangaId, currentChapterId, onPick, children }: ChapterPickerProps) {
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <>
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10 shrink-0 sm:h-9 sm:w-9"
          onClick={() => setOpen(true)}
          aria-label="Chọn chương"
          title="Chọn chương"
        >
          <ListOrdered className="h-4.5 w-4.5" aria-hidden />
        </Button>
        <Drawer open={open} onOpenChange={setOpen}>
          <DrawerContent className="mx-auto max-w-lg">
            <DrawerHeader className="pb-1">
              <DrawerTitle>Chọn chương</DrawerTitle>
            </DrawerHeader>
            <div className="pb-6">
              <ChapterList
                mangaId={mangaId}
                currentChapterId={currentChapterId}
                onPick={onPick}
                onClose={() => setOpen(false)}
              />
            </div>
          </DrawerContent>
        </Drawer>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <ChapterList
          mangaId={mangaId}
          currentChapterId={currentChapterId}
          onPick={onPick}
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
