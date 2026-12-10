# VIDEO_PLAYER_GUIDE — Trình phát Cinema

> Player: `src/features/cinema/cinema-watch.tsx` — build trực tiếp trên HTML5 `<video>` (không thêm thư viện), tải động dạng lazy chunk chỉ khi vào trang xem phim.

## Tính năng

- Play/Pause (nút, click vào video, phím Space/K), seek bar + hiển thị thời gian hiện tại/tổng, tua nhanh chậm ±10 giây (nút và phím ←/→, double-tap hai bên trái/phải màn hình trên mobile).
- Âm lượng + mute (phím M, ↑/↓), tốc độ phát 0.5x–2x, Picture-in-Picture, toàn màn hình (phím F).
- Tập trước/sau (phím P/N khi tồn tại), autoplay tập tiếp theo tùy chọn (checkbox “Tự động tập tiếp”, lưu ở trình duyệt).
- Tự động **tiếp tục xem**: mở lại tập sẽ tua tới vị trí đã lưu; thanh tiến độ trong danh sách tập/trang chi tiết hiển thị % đã xem.
- Trạng thái tải đệm (spinner), trạng thái lỗi có nút Thử lại (ký lại URL phát mới).
- Điều khiển tự ẩn sau 3 giây khi đang phát (di chuột/chạm lại để hiện), con trỏ chuột ẩn theo.
- Tôn trọng `prefers-reduced-motion` ở lớp animation chung của ứng dụng.

## Lưu tiến độ

- Lưu mỗi ~10 giây khi đang phát, thêm khi tạm dừng, khi chuyển tập và khi rời trang.
- Gửi bằng `PUT /api/video/progress` (một request/10 giây là đủ mượt cho resume, không ghi DB mỗi giây).
- Hoàn thành ≥95% coi như đã xem xong (không hiện ở “Đang xem”), lịch sử xem vẫn ghi nhận.

## Tương thích định dạng

| Hồ sơ nguồn | Container/Codec | Chrome/Edge/Firefox/Android | Safari/iOS |
|---|---|---|---|
| High/Balanced/Saver/Ultra | WebM · AV1 10-bit + Opus | ✅ | ⚠️ Tùy phiên bản iOS (AV1 hỗ trợ từ iOS 17 một phần) |
| Compat | MP4 · H.264 + AAC | ✅ | ✅ |

Nếu khán giả chủ yếu iPhone đời cũ: chọn hồ sơ **Compat (H.264)** khi import các bộ đó. Hệ thống cố ý chỉ lưu **một** bản/phim để tiết kiệm dung lượng — muốn thêm bản H.264 song song cho một tập đã có bản AV1 thì import lại tập đó với hồ sơ Compat (tập đã tồn tại sẽ được báo SKIPPED_EXISTS ở bước preview nếu trùng số — hãy xóa tập cũ trước khi nhập lại bằng hồ sơ khác).

## Phụ đề & chất lượng

- Bảng `video_subtitles` đã có trong schema (chuẩn bị sẵn), giao diện/phát chưa hiển thị track phụ đề trong đợt này — không có nút phụ đề giả.
- Chọn chất lượng chỉ có ý nghĩa khi một tập tồn tại nhiều nguồn phát; player hiển thị thông tin codec/kích thước của nguồn chính trong payload API, giao diện xem không dựng menu chất lượng giả.
