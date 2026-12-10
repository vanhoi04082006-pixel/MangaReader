# VIDEO_STORAGE_GUIDE — Lưu trữ & phân phối video trên Multi-Storage

> Nền tảng: Storage Abstraction Layer đã có từ đợt Multi-Storage (`src/lib/storage/*`) — Cinema tái sử dụng nguyên vẹn, chỉ thêm khái niệm **mục đích kho** và các kind object cho video.

## 1. Mục đích kho (media purpose)

Mỗi provider có trường `media_purpose`: `manga | video | mixed | read_only` (sửa được ở Admin → Quản lý lưu trữ → Sửa kho).

| Kho hiện tại | Mục đích | Lý do |
|---|---|---|
| R2 `manga-storage` (#1) | `manga` | Bảo toàn dung lượng cho truyện (~7,9GB đã dùng) — video không vào đây |
| B2 `mangareader-storage-02` (#2) | `mixed` | Nhận video trước tiên theo priority + overflow manga |
| R2 `mangareader-storage-03` (#3) | `manga` | Theo yêu cầu “không tích hợp kho 03 cho video” |
| R2 `mangareader-storage-04` (#4) | `mixed` | Kho dự phòng video sau B2 |

Router lọc ứng viên theo mục đích **trước** khi xét ngưỡng/priority (kể cả khi chọn kho thủ công): upload truyện không bao giờ rơi vào kho `video`-only và ngược lại. `read_only` không nhận bất cứ upload mới nào.

## 2. Luồng object của một tập phim

| Giai đoạn | Kind | Nơi lưu | Số phận |
|---|---|---|---|
| Thumbnail người dùng upload kèm | `EPISODE_THUMBNAIL` | kho video (mixed) | Giữ nguyên làm thumbnail tập |
| Video gốc (staging) | `VIDEO_STAGING` | kho video | Bị xóa sau khi bản nén xác minh xong (gọi một lần qua complete `deleteStaging`) |
| Bản đã nén (phát chính) | `VIDEO` | kho video | Nguồn phát duy nhất (`is_playback_primary`) |
| Thumbnail worker trích | `EPISODE_THUMBNAIL` | kho video | Chỉ tạo khi tập chưa có thumbnail |

Mọi object đều được **server HEAD-verify** (tồn tại + đúng kích thước) trước khi ghi nhận; counters quota chuyển reserved→used đúng như luồng ảnh truyện. Xóa tập/bộ dùng chung đường `markDeletePending → xóa storage → gỡ metadata` đã kiểm chứng, không bao giờ mất tham chiếu tới object thật khi xóa lỗi (retry qua cleanup).

## 3. Quota & chi phí

- Mỗi kho có quota/threshold **hạn mức thập phân chính xác** (10.000.000.000 / 9.900.000.000 bytes) để không bao giờ vượt free tier — xem `STORAGE_CONFIGURATION.md`. Video dùng chung cơ chế reserve nguyên tử + spillover theo priority trong nhóm kho đủ điều kiện theo mục đích.
- Tổng ngân sách video hiện tại: B2 (~9,9GB trống) + R2-04 (~9,9GB trống) ≈ **19,8GB** trước khi cần thêm kho video mới.
- B2 giữ **Private** + “Keep all versions”: bản version cũ của object đã xóa vẫn tính dung lượng phía B2 nhưng không hiển thị trong danh sách mới nhất. Theo dõi bằng nút **Quét bucket** (so `bucketBytes` với dung lượng quản lý) và đặt lifecycle xóa version cũ trong B2 Console nếu độ lệch phình to.
- Upload lớn: presigned PUT trực tiếp browser/worker → storage (không qua Vercel Functions); giới hạn staging hiện tại 2GB/file ở presign. Multipart/resumable cho file cực lớn là hướng nâng cấp sau (xem báo cáo triển khai).

## 4. Phát video (delivery)

- Một bản nén duy nhất cho mỗi tập (mặc định), phát progressive qua presigned GET ngắn hạn theo đúng kho chứa object — server ký URL tại thời điểm xem, **không lưu URL cố định trong DB**.
- Range seeking hoạt động trên cả R2/B2 (đã kiểm chứng Range 206 với bản AV1 trên B2).
- Không lưu đồng thời nhiều rendition 360/480/720/1080 — chỉ tạo thêm bản H.264 compat khi admin chủ động chọn hồ sơ `compat` cho đợt import đó.
