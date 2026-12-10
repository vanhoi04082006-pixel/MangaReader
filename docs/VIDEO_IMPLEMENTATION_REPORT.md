# VIDEO_IMPLEMENTATION_REPORT — Báo cáo triển khai Video Platform (Cinema)

> Branch: `feat/cinema-video-platform` · Chưa merge `main`, chưa deploy production (theo §22). Migration `0005` **đã áp dụng lên Supabase production** (bảng mới hoàn toàn additive, app cũ không đọc các bảng này nên an toàn tồn tại trước khi deploy code).

## 1. Đã hoàn thành (PASS)

### Nền tảng dữ liệu & storage

- Migration `0005_video_platform.sql`: 12 bảng video (series/episodes/sources/subtitles/genres×2/favorites/watch_progress/watch_history/import_batches/import_items/processing_jobs), RLS admin-only, unique chống trùng tập; mở rộng `storage_objects.kind` cho VIDEO/THUMBNAIL/VIDEO_COVER/EPISODE_THUMBNAIL/VIDEO_STAGING + cột `video_series_id/video_episode_id`; thêm `storage_providers.media_purpose` với gán mặc định theo bucket hiện có (kho 1 + kho 3 = `manga`, B2 + kho 4 = `mixed`).
- Prisma models đồng bộ cả hai schema (đã validate).
- Router lọc theo mục đích nội dung ở cả chọn tự động lẫn chọn tay; `acquireUploadSlot` nhận `mediaPurpose`.
- Migration `0004_rate_limit_atomic.sql` (từ PR #24) cũng đã được áp dụng lên production trong cùng phiên (hàm `rate_limit_hit` tồn tại) — lưu ý file đã đổi tên 0003→0004 khi merge #24 để tránh trùng số.

### Bulk importer + parser

- `src/lib/video/filename-parser.ts`: nhận diện SxxEyy / Episode·EP·E·Chapter / số cuối tên (loại trừ năm + token chất lượng), số lẻ thập phân, OVA/Special, thumbnail hint; matching không phụ thuộc thứ tự chọn file, phát hiện trùng/thiếu/không nhận diện được; 19 unit test PASS (gồm 100 tập xáo trộn).
- UI **BulkVideoImporter**: kéo-thả/chọn nhiều file, bảng preview sửa được số tập/tên/season, checkbox từng tập, trạng thái ghép, chọn hồ sơ nén, tải staging+thumbnail song song 2 luồng, báo lỗi từng tập, không ghi đè tập đã tồn tại (server trả SKIPPED_EXISTS).

### Compression + Worker

- `scripts/video-worker.ts` (Bun): claim nguyên tử + lease 15 phút (tự requeue khi hết hạn, tối đa 3), tải staging qua presigned URL, ffprobe phân tích, CRF thích ứng theo bits-per-pixel trong dải của hồ sơ, encode AV1 10-bit + Opus (hoặc H.264+AAC với hồ sơ Compat), tiến độ theo thời gian phát của FFmpeg báo về server mỗi ≥2%/4 giây, hủy từ Admin có hiệu lực ở lần báo kế, validate duration + decode toàn bộ, trích thumbnail khi thiếu, upload output qua worker presign (quota video), complete với checksum SHA-256 — sau đó server HEAD-verify lần cuối, lưu `video_sources`, xóa staging.
- 5 hồ sơ nén (High/Balanced/Saver/Ultra/Compat), không bao giờ upscale. Đã chạy thật: video mẫu 805.837 → 631.289 bytes (−21,7%, testsrc nhiễu nặng), ép xác minh Range 206 khi phát.

### Cinema frontend (tách biệt thật với Manga)

- **CinemaShell** riêng (header, search, bottom nav mobile) + scope token tối điện ảnh (`.cinema-scope`), không dùng layout Manga.
- **ProductSwitcher** Manga⇄Cinema ở reader shell, admin shell và trong Cinema; lưu lựa chọn, vào lại trang chủ sẽ quay về đúng không gian; phiên đăng nhập giữ nguyên khi chuyển đổi.
- Trang: Cinema Home (hero nổi bật từ dữ liệu thật, Đang xem, Mới cập nhật, Khám phá thể loại), Library (tìm/lọc/sắp xếp/phân trang), Series Detail (xem ngay/xem tiếp, yêu thích, lưới tập 16:9), Watch (player tự xây trên HTML5 video: seek/volume/speed/fullscreen/PiP/phím tắt/double-tap mobile/auto-next/lưu tiến độ throttle 10s), Favorites, History.
- Cinema được **lazy-load** (`React.lazy`) — bundle của Manga không tải player/Cinema code.
- Admin Cinema: danh sách dạng bảng, form Thêm phim (ảnh bìa riêng kéo-thả + xem trước) kèm Bulk Importer ngay bên dưới, trang Quản lý (sửa thông tin, đổi bìa, bảng tập + xuất bản từng tập, thêm tập trống, importer), Hàng đợi xử lý (tiến độ trực tiếp 5s/lần, dung lượng gốc→đã nén, hủy/thử lại).

### Bảo mật đã áp dụng

Worker token riêng (so sánh hằng số thời gian cố định qua XOR), spawn FFmpeg bằng argv (không shell, không chèn tên file người dùng), presigned upload có hạn + ký Content-Length, mọi finalize đều HEAD-verify trước khi ghi DB, signed URL phát video sinh theo request (không lưu cố định), không ghi secret vào log.

## 2. Chưa hoàn thành / giới hạn (nói thẳng)

| Hạng mục | Trạng thái | Ghi chú |
|---|---|---|
| Merge/deploy production | **Chưa làm (theo yêu cầu §22)** | Branch + PR sẵn sàng; merge sẽ tự deploy qua Vercel như các đợt trước |
| Multipart/resumable cho staging >2GB | **NOT TESTED / chưa làm** | Presign PUT đơn là giới hạn hiện tại (2GB); file lớn hơn cần multipart thật ở đợt sau |
| Phụ đề hiển thị trong player | **Chưa làm** (schema `video_subtitles` đã có) | Không dựng UI giả; thêm track VTT là việc tiếp theo hợp lý |
| Chọn chất lượng nhiều rendition | **Chưa làm** (một bản/tập theo thiết kế tiết kiệm) | Chuẩn bị sẵn bằng cách nhập lại tập với hồ sơ khác sau khi xóa tập cũ |
| AV1 trên Safari/iOS thật | **NOT TESTED** | Không có thiết bị iOS trong môi trường; hồ sơ Compat là đường dự phòng |
| Kill worker giữa encode để test lease-requeue | **NOT TESTED** (logic đã cài) | Đã chứng minh qua đường suy luận từ code + claim mới nhận job QUEUED sau khi reset thủ công trong lúc debug |
| Ảnh OG/manifest thương hiệu mới | **Không làm** (đã hủy redesign theo ý bạn ở phiên trước) | Cinema dùng logo mascot hiện tại chung với Manga |

## 3. File chính đã tạo/sửa

- **Mới:** `supabase/migrations/0005_video_platform.sql`, `src/lib/video/{filename-parser,profiles}.ts`, `src/services/video-service.ts`, `src/schemas/video.ts`, `scripts/video-worker.ts`, toàn bộ `src/app/api/video/**` (23 route), `src/features/cinema/*` (shell, shared, home, library, detail, watch, user, routes), `src/features/admin/{admin-cinema-list,admin-cinema-new,admin-cinema-manage,admin-cinema-queue,bulk-video-importer}.tsx`, `src/components/layout/product-switcher.tsx`, `tests/video-parser.test.ts`, 9 file `docs/VIDEO_*.md` (+ `BULK_VIDEO_IMPORT_GUIDE.md`).
- **Sửa:** `src/lib/storage/{types,router,registry,manager}.ts` (mediaPurpose + probe cột video), `src/schemas/index.ts` (presign kinds video + MIME video + giới hạn staging), `src/app/api/uploads/presign*/route.ts` (nhánh validation video + purpose manga), `src/app/api/video/jobs/[id]/retry` (mới), `src/components/manga-app.tsx` (lazy Cinema + redirect sản phẩm + admin cinema routes), hai shell (switcher + nav Cinema, nhãn “Lưu trữ”), `src/hooks/queries.ts` (hooks video), `src/types/index.ts` (DTO Cinema), `.env.example`, `package.json` (`worker:video`), Prisma hai schema.

## 4. Rủi ro còn tồn tại

1. **B2 giữ mọi version**: staging đã xóa vẫn còn bản version cũ tính dung lượng phía B2 — theo dõi cột lệch qua “Quét bucket” và đặt lifecycle xóa version cũ trong B2 Console khi dung lượng phình.
2. **Staging chiếm quota video tạm thời**: trong lúc worker chưa xử lý, bản gốc + bản nén cùng tồn tại — hàng đợi dài có thể lấp đầy kho video; theo dõi ở Hàng đợi xử lý + Storage Manager.
3. **Worker là điểm đơn lẻ**: encoding phụ thuộc một máy chạy worker; tắt máy là job dừng ở QUEUED (an toàn, không mất dữ liệu), bật lại là chạy tiếp.
4. **Chênh lệch GB/GiB**: caps đã quy về byte thập phân chính xác (10 tỷ/kho, ngưỡng 9,9 tỷ) nên không phát sinh phí storage trong điều kiện định nghĩa GB thập phân của nhà cung cấp; nếu một nhà cung cấp tính theo GiB thì phần 737MB “lãng phí” kia là biên an toàn có chủ đích.
