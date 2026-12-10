# VIDEO_ARCHITECTURE — Kiến trúc nền tảng Cinema

> Trạng thái: đã triển khai trên branch `feat/cinema-video-platform` (chưa merge/deploy theo §22). Tài liệu liên quan: `VIDEO_DATABASE_SCHEMA.md`, `BULK_VIDEO_IMPORT_GUIDE.md`, `VIDEO_COMPRESSION_GUIDE.md`, `VIDEO_WORKER_SETUP.md`, `VIDEO_STORAGE_GUIDE.md`, `VIDEO_PLAYER_GUIDE.md`, `VIDEO_TEST_REPORT.md`, `VIDEO_IMPLEMENTATION_REPORT.md`.

## 1. Tổng quan

MangaReader mở rộng thành nền tảng **hai sản phẩm trong một hệ sinh thái**:

- **Manga** — giữ nguyên 100% (giao diện Tsundoku hiện tại, hash-router, reader, upload) theo ghi chú chốt giao diện cũ.
- **Cinema** — trải nghiệm xem phim độc lập: shell/navigation/theme riêng (`.cinema-scope` tối điện ảnh, không tint tím), chỉ dùng chung nền tảng (auth, DB, Multi-Storage, design primitives shadcn).

```
Reader (Manga)                Cinema (lazy chunk)
┌──────────────────┐          ┌──────────────────┐
│ ReaderAppShell   │          │ CinemaShell      │
│ #/ #/library ... │   ⇄      │ #/cinema/*       │
└────────┬─────────┘ switcher └────────┬─────────┘
         │  ProductSwitcher (localStorage mr-product)   │
         └──────────────┬──────────────┘
                        ▼
              ┌──────────────────────┐        ┌─────────────────────────┐
              │  API (Next.js)       │ claim  │ Local Video Worker (Bun)│
              │  /api/video/*        │◀──────▶│ FFmpeg/FFprobe AV1+Opus │
              │  /api/uploads/presign│ upload │ scripts/video-worker.ts │
              └──────────┬───────────┘        └───────────┬─────────────┘
                         ▼                                ▼
              Supabase (PostgREST)              Object storage (R2/B2 qua
              + Multi-Storage Manager            presigned URL, worker không
              (purpose manga/video)              giữ credential storage)
```

## 2. Luồng dữ liệu chính (import → nén → phát)

1. Admin chọn hàng loạt file (video + ảnh) → parser nhận diện/ghép cặp → preview sửa được → xác nhận.
2. Browser tạo batch + episodes (draft) qua API, upload **staging** (bản gốc) và thumbnail (nếu có) trực tiếp lên storage qua presigned PUT (mediaPurpose=video).
3. API xác minh staging (HEAD + MIME + kích thước) rồi tạo **processing job QUEUED**.
4. **Local Worker** claim job (token riêng `VIDEO_WORKER_TOKEN`) → tải staging qua presigned GET → FFprobe phân tích → chọn CRF theo độ phức tạp → encode AV1+Opus (hoặc H.264 profile compat) → validate (duration + decode test) → trích thumbnail khi thiếu → upload bản đã nén qua worker presign → complete (server HEAD-verify lần cuối, lưu `video_sources`, xóa staging).
5. Tập ở trạng thái **READY nhưng chưa xuất bản** — admin bật Xuất bản ở trang quản lý; người xem mở Watch page: API ký presigned GET của nguồn phát chính (không qua Vercel Functions), player phát progressive với Range/seek, tiến độ xem lưu mỗi ~10 giây.

## 3. Tách module & hiệu năng bundle

- Cinema routes được `React.lazy` trong `manga-app.tsx` — chunk Cinema + player **không tải** khi chỉ đọc manga; ngược lại manga reader không nằm trong chunk Cinema.
- Cinema dùng lại primitives có sẵn (Button/Dialog/Select/Skeleton…), không thêm thư viện player nào (HTML5 `<video>` tự xây controls) — không phình bundle, không phụ thuộc ngoài.
- Worker không chạy trên Vercel: encoding dài chạy local/PC của admin qua Bun + FFmpeg có sẵn.

## 4. Định tuyến

- Manga: giữ nguyên mọi hash route cũ (`#/`, `#/library`, `#/manga/:id`, `#/reader/...`, `#/admin/...`).
- Cinema: `#/cinema`, `#/cinema/library`, `#/cinema/series/:id`, `#/cinema/watch/:seriesId/:episodeId`, `#/cinema/favorites`, `#/cinema/history`.
- Admin Cinema: `#/admin/cinema`, `#/admin/cinema/new`, `#/admin/cinema/queue`, `#/admin/cinema/:seriesId`.
- Vào trang chủ lần đầu với lựa chọn đã lưu “Cinema” → tự chuyển sang Cinema (một lần, không vòng lặp).

## 5. Bảo mật (tóm tắt — chi tiết ở VIDEO_IMPLEMENTATION_REPORT)

Admin session cho mọi API quản trị; worker token riêng cho claim/progress/complete/presign; presigned URL ngắn hạn, không lưu URL cố định trong DB; filename từ người dùng không bao giờ vào shell command (spawn argv trực tiếp, không qua shell); staging/thumbnail/output đều qua presign + HEAD verify phía server trước khi ghi nhận.
