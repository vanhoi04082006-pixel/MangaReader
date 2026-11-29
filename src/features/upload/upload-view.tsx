"use client";

// =============================================================
// Upload View (ADMIN) — màn hình "Thêm & nhập truyện" với 2 chế độ:
//  - Nhập nhiều truyện từ thư mục (batch import — mặc định)
//  - Upload từng chương (single — ZIP/thư mục/ảnh rời)
//
// Deep-link: #/admin/upload?manga=<id>&chapter=<id> → mở thẳng tab
// đơn lẻ (dùng từ trang quản lý truyện: "Upload thêm / thay trang").
// Toàn bộ engine upload + batch import giữ nguyên.
// =============================================================

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BatchImportTab } from "@/features/upload/batch-import-tab";
import { SingleUploadTab } from "@/features/upload/single-upload-tab";
import { FolderTree, Images } from "lucide-react";
import { useHashRoute } from "@/lib/client/hash-router";

export function UploadView() {
  const route = useHashRoute();
  // Hỗ trợ deep-link: ?manga=<id>&chapter=<id> → mở tab upload đơn lẻ
  const queryManga = route.query.get("manga");
  const queryChapter = route.query.get("chapter");
  const defaultTab = queryManga ? "single" : "batch";

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Thêm &amp; nhập truyện</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Nhập hàng loạt từ thư mục hoặc upload lẻ từng chương.
        </p>
      </div>

      <Tabs defaultValue={defaultTab} className="gap-5">
        <TabsList className="h-auto w-full flex-nowrap gap-1 overflow-x-auto rounded-xl bg-muted/60 p-1 sm:w-fit">
          <TabsTrigger
            value="batch"
            className="shrink-0 gap-2 rounded-lg px-3 py-2 text-xs font-semibold data-[state=active]:bg-background data-[state=active]:shadow-sm sm:text-sm"
          >
            <FolderTree className="h-4 w-4" aria-hidden />
            Nhập từ thư mục
          </TabsTrigger>
          <TabsTrigger
            value="single"
            className="shrink-0 gap-2 rounded-lg px-3 py-2 text-xs font-semibold data-[state=active]:bg-background data-[state=active]:shadow-sm sm:text-sm"
          >
            <Images className="h-4 w-4" aria-hidden />
            Upload từng chương
          </TabsTrigger>
        </TabsList>

        <TabsContent value="batch" className="mt-0">
          <BatchImportTab />
        </TabsContent>
        <TabsContent value="single" className="mt-0">
          <SingleUploadTab initialMangaId={queryManga} initialChapterId={queryChapter} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
