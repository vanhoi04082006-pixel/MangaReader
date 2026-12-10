# VIDEO_DATABASE_SCHEMA — Lược đồ dữ liệu Cinema

Migration: `supabase/migrations/0005_video_platform.sql` (**đã áp dụng trực tiếp lên Supabase production** bằng `supabase db query --linked`). Idempotent, chỉ thêm bảng/cột, không sửa dữ liệu cũ. Prisma models đã đồng bộ ở cả hai schema (`schema.prisma`, `schema.postgres.prisma`).

## Bảng mới

| Bảng | Vai trò | Khóa/ràng buộc đáng chú ý |
|---|---|---|
| `video_genres` | Thể loại phim (tách khỏi genre truyện) | `name` unique |
| `video_series` | Bộ phim: title, slug unique, alt titles, mô tả, cover/banner key, năm, status (`ONGOING/COMPLETED/HIATUS/DROPPED`), `is_published` | `slug` unique |
| `video_series_genres` | Liên kết series ↔ genre | PK kép, cascade |
| `video_episodes` | Tập: `episode_number` text đã chuẩn hóa ("1", "12.5", "OVA"), `episode_sort` float để sắp xếp, `season_number`, thumbnail_key, duration_sec, `processing_status`, `is_published` | Unique `(series_id, season_number, episode_number)` — chống trùng tập ở tầng DB |
| `video_sources` | Nguồn phát của tập: provider, object_key unique, container/codec/resolution/fps/bitrate, file_size, original_file_size, compression_ratio, checksum sha256, etag, cờ `is_original`/`is_playback_primary` | `object_key` unique |
| `video_subtitles` | Phụ đề (dự phòng cho sau này) | FK episode cascade |
| `video_favorites` | Yêu thích theo user | PK kép (user, series) |
| `watch_progress` | Tiến độ xem hiện tại | PK (user, episode), upsert theo lần xem |
| `watch_history` | Lịch sử xem (mỗi cặp user×episode 1 dòng, cập nhật watched_at) | Unique (user, episode) |
| `video_import_batches` | Đợt nhập: series, profile, tổng/đã xong/lỗi, trạng thái | FK series cascade |
| `video_import_items` | Từng tập trong đợt: tên file video/thumb, staging/thumbnail object key, trạng thái item | FK batch cascade |
| `video_processing_jobs` | Hàng đợi nén: episode/series/item, staging key + provider, profile, status/stage, progress %, retry, lease (worker + hạn), thống kê nén (gốc/đã nén/bitrate/thời gian encode/validation), error | Index theo (status, created_at) cho claim |

## Thay đổi bảng cũ

- **`storage_objects`**: thêm `video_series_id`, `video_episode_id` (FK set-null) + index; nới ràng buộc `kind` gồm thêm `VIDEO`, `THUMBNAIL`, `VIDEO_COVER`, `EPISODE_THUMBNAIL`, `VIDEO_STAGING` (giữ `PAGE`, `COVER` nguyên vẹn).
- **`storage_providers`**: thêm `media_purpose` (`manga|video|mixed|read_only`, mặc định `mixed`). Gán mặc định khi áp migration theo bucket: `manga-storage` → `manga`, `mangareader-storage-02` → `mixed`, `mangareader-storage-03` → `manga`, `mangareader-storage-04` → `mixed`. Router lọc theo mục đích ở tầng chọn kho (kể cả manual selection).

## RLS

Mọi bảng mới bật RLS với policy admin-only (`public.is_admin()`) giống các bảng cũ; app truy cập qua service role ở server. Ranh giới phân quyền thật vẫn là `requireAdmin*` ở API layer.

## Trạng thái tập & job (state machine)

- Job: `QUEUED → ANALYZING → ENCODING → VALIDATING → UPLOADING → VERIFYING → COMPLETED` (hoặc `FAILED` sau quá retry, `CANCELLED` từ admin; lease hết hạn >15 phút tự về `QUEUED` tối đa 3 lần).
- Episode: `QUEUED/ANALYZING/.../READY` đồng bộ từ job; `is_published` độc lập (chỉ admin bật khi đã READY).
- Import item: `PENDING_UPLOAD → READY` (đã có job) `→ COMPLETED/FAILED`, hoặc `SKIPPED_EXISTS` nếu tập đã có trong DB.
