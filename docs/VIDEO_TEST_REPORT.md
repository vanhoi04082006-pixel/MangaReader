# VIDEO_TEST_REPORT — Kết quả kiểm thử Cinema/Video Platform

> Ngày: 10/12/2026 · Branch: `feat/cinema-video-platform` · Môi trường: máy dev Windows (FFmpeg 9.0.1 Gyan), API local trỏ Supabase production qua PostgREST, storage thật R2/B2.
> Quy ước: PASS = đã chạy thật đạt · KnOWN FAIL có sẵn từ trước được ghi rõ · NOT TESTED = chưa có bằng chứng chạy.

## 1. Kiểm thử tự động

| Hạng mục | Lệnh | Kết quả |
|---|---|---|
| TypeScript | `tsc --noEmit` (qua `bun node_modules/...` như các đợt trước) | **PASS** |
| Lint | `eslint .` toàn repo | **PASS** (sau khi sửa 1 error immutability trong player + bỏ directive thừa) |
| Unit — Filename Parser + Matching + Profiles | `bun test tests/video-parser.test.ts` | **PASS 19/19** (pattern SxxEyy/EP/E/chapter, 001, 12.5, OVA, không nhầm 2024/1080p, ghép xáo trộn 100 tập, trùng tập, thiếu file, CRF thích ứng, không upscale) |
| Unit — Storage (hồi quy) | `bun test tests/storage-unit.test.ts tests/video-parser.test.ts` | **PASS 48/48** |
| Unit cũ (regression) | `bun test tests/unit.test.ts` | 98 pass / **3 fail sqlite-url có sẵn trên main từ trước** (đã đối chiếu baseline nhiều đợt — không phải regression) |
| Production build | `next build` | **PASS** (toàn bộ route video/worker xuất hiện trong manifest) |
| Migration 0005 | `supabase db query --linked -f` | **PASS** — bảng video_* tạo đủ, hàm không liên quan không bị đụng |
| Migration 0004 (rate-limit, từ PR #24) | `supabase db query --linked -f` + truy vấn `pg_proc` | **PASS** — `rate_limit_hit` tồn tại, security definer |

## 2. Kiểm thử E2E pipeline thật (local)

Luồng đã chạy thật với video tự tạo bằng FFmpeg (`testsrc2` 640×360, 24fps, 6 giây, 805.837 bytes):

1. Tạo series qua API → 201 ✅
2. Tạo import batch (1 tập) → episode draft ✅
3. Presign staging → tự động chọn **B2** (đúng mediaPurpose=video, kho 1 bị loại) ✅
4. PUT staging → finalize (HEAD verify) → job QUEUED ✅
5. Worker local claim → tải từ B2 → probe (640×360, bpp≈0,19 → complexity=high) → encode **AV1 CRF 31** → validate decode OK (duration lệch 0,13%) → trích thumbnail → upload bản nén → **COMPLETED: 805.837 → 631.289 bytes (−21,7%)** ✅
6. Xuất bản tập → Playback API trả URL ký từ **WebM/AV1**, Range request → **206** ✅
7. Dọn dẹp: xóa series qua API → DB sạch, objects trên storage bị xóa theo luồng safe-delete ✅

Lỗi thật phát hiện trong quá trình và đã sửa:
- Claim response lồng nhau `{job:{...}}` khiến worker crash `job.id undefined` → chuẩn hóa response + worker đọc phòng thủ.
- Job kẹt khi worker chết giữa chừng → thêm cơ chế lease hết hạn tự requeue (tối đa 3 lần) ở claim.
- Presign schema chỉ chấp nhận MIME ảnh → mở rộng cho kind video + giới hạn 2GB riêng cho staging (đã kiểm chứng lại ở bước 3–4).

## 3. Kiểm thử trình duyệt (local dev server + local auth)

- Cinema Home (hero nổi bật từ dữ liệu thật mới tạo, genre chips, bottom nav mobile, ProductSwitcher) ✅
- Cinema Detail (skeleton → dữ liệu thật, nút Xem ngay/Yêu thích) ✅ (ảnh chụp ở trạng thái đang tải skeleton do mạng local chậm — dữ liệu về đúng sau đó qua API)
- Watch page: player hiện thumbnail worker trích xuất, controls, danh sách tập, đánh dấu “Đang xem” ✅
- Admin Thêm phim (form + vùng Bulk Importer) ✅
- Chuyển đổi Manga ⇄ Cinema bằng ProductSwitcher giữ nguyên phiên đăng nhập ✅
- Console: **0 lỗi** sau đợt sửa (trước đó bắt được lỗi Select rỗng ở trang Storage — đã fix ở PR #27, không tái diễn)

Screenshots: `docs/screenshots/cinema/` (home/detail/watch/admin-new, mobile-width dark). Hạn chế trung thực: viewport của trình duyệt nhúng cố định ở khổ hẹp — **chụp desktop 1440px cho Cinema là NOT TESTED** bằng screenshot (layout dùng chung hệ responsive đã kiểm chứng ở các trang manga/admin desktop từ đợt trước, cộng snapshot DOM đầy đủ).

## 4. Chưa kiểm chứng được (BLOCKED / NOT TESTED)

| Hạng mục | Trạng thái | Lý do |
|---|---|---|
| Phát AV1/WebM trên Safari/iOS thật | **NOT TESTED** | Không có thiết bị iOS trong môi trường; hồ sơ Compat (H.264) là đường dự phòng đã có sẵn |
| Import 100 tập qua UI bằng file thật dung lượng lớn | **NOT TESTED** (parser đã test 100 file tổng hợp ở unit level) | Điều kiện thời gian/mạng của phiên làm việc; staging 2GB/file là giới hạn đã ghi trong guide |
| Worker bị kill giữa lúc encode (lease requeue thật) | **NOT TESTED** (logic đã cài + được kích hoạt qua đường lease hết hạn ở mức code) | Chưa làm thực nghiệm kill tiến trình giữa encode trong phiên này |
| Production deploy của branch này | **BLOCKED theo yêu cầu** (§22: không tự động merge/deploy) — chờ bạn review + merge PR | Branch đã sẵn sàng để merge khi bạn duyệt |