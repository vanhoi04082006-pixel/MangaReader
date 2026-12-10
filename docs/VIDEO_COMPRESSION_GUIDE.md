# VIDEO_COMPRESSION_GUIDE — Động cơ nén video thông minh

> ⚠️ **ĐÃ NGỪNG SỬ DỤNG (quyết định vận hành sau khi triển khai):** toàn bộ upload chuyển sang đường trực tiếp không nén — file gốc được đăng ký làm nguồn phát ngay sau khi tải lên, worker nén đã bị gỡ khỏi codebase. Tài liệu này giữ lại làm hồ sơ lịch sử của giai đoạn thử nghiệm.

> Worker: `scripts/video-worker.ts` (Bun + FFmpeg). Hồ sơ dùng chung UI/worker: `src/lib/video/profiles.ts` (`resolveEncodeParams` thuần, có unit test).

## Nguyên tắc

- **Không bitrate cố định cho mọi video**: phân tích nguồn bằng FFprobe (độ phân giải, fps, bitrate, thời lượng, codec) rồi tính *bits-per-pixel* để chọn CRF thích ứng trong dải của từng hồ sơ.
- **Không bao giờ upscale**: nguồn 360p vào hồ sơ 1080p vẫn giữ 360p.
- **Không transcode vô ích**: worker luôn tạo bản phát từ staging (quy trình chuẩn), nhưng CRF được nâng lên trong giới hạn khi nội dung đơn giản (ít chuyển động) để không phí dung lượng; cảnh phức tạp/nhiễu được hạ CRF để giữ chất.
- Kiểm tra sau nén bắt buộc: ffprobe lại output (sai lệch thời lượng ≤ 2% mới đạt kỳ vọng), decode thử toàn bộ bằng `ffmpeg -v error -f null` — lỗi giải mã thì job FAIL, không đánh dấu READY.
- Thống kê hiển thị đúng bản chất: dung lượng gốc/thực tế lấy từ HEAD object thật sau upload; “dung lượng dự kiến” khi preview là **ước tính** (`estimateOutputBytes`) và được ghi nhãn ước tính, không bao giờ trình bày như kết quả.

## Hồ sơ nén (preset)

| Hồ sơ | Trần độ phân giải | Video | CRF cơ sở (khoảng thích ứng) | Audio | Container |
|---|---|---|---|---|---|
| **High Quality** | 1080p | AV1 10-bit (libsvtav1, preset 6) | 30 (24–36) | Opus 128k | WebM |
| **Balanced** (mặc định) | 720p | AV1 10-bit (preset 7) | 34 (28–40) | Opus 96k | WebM |
| **Storage Saver** | 480p | AV1 10-bit (preset 8) | 40 (34–46) | Opus 64k | WebM |
| **Ultra Saver** | 360p | AV1 10-bit (preset 9) | 46 (40–51) | Opus 48k | WebM |
| **Compat (H.264)** | 1080p | H.264 (libx264, medium) | 23 (18–28) | AAC 128k | MP4 |

Ghi chú tương thích: AV1+Opus/WebM phát tốt trên Chrome/Edge/Firefox/Android hiện đại; Safari/iOS hỗ trợ AV1 ngày càng rộng nhưng không đồng đều theo phiên bản — nếu khán giả chính dùng iPhone đời cũ, chọn **Compat (H.264)** cho các bộ đó (đổi dung lượng lớn hơn, đánh đổi là phát được mọi nơi). Chỉ tạo rendition thứ hai khi chủ động chọn — hệ thống mặc định **một** bản nén duy nhất cho mỗi tập để tiết kiệm dung lượng tối đa.

## Content-aware: cách chọn CRF

1. Probe nguồn: `bitsPerPixel = bitrate / (rộng × cao × fps)` tại độ phân giải đích.
2. `bpp ≥ 0.18` (nhiều chuyển động/chi tiết) → CRF cơ sở −3 (chặt hơn).
3. `bpp ≤ 0.06` (cảnh tĩnh/ít nhiễu) → CRF cơ sở +3 (nhẹ hơn).
4. Giữa hai mốc → giữ nguyên CRF của hồ sơ. Mọi điều chỉnh bị kẹp trong `[crfMin, crfMax]` của hồ sơ.

Ví dụ đã kiểm chứng thật: video test 640×360 “testsrc2” (nhiễu nặng, bpp≈0,19) với Balanced ra CRF 31, output giảm 21,7% và decode sạch — nội dung thật (anime tĩnh) thường giảm sâu hơn nhiều.

## Những gì không làm

- Không chuyển video thành ảnh tĩnh hàng loạt; không mã hóa video thành ảnh để lách chính sách.
- Không cam kết tỉ lệ nén cố định — tỉ lệ phụ thuộc nội dung nguồn (ảnh tĩnh nén sâu hơn cảnh quay nhiễu).
- Không xóa video gốc trên đĩa của bạn: staging trên storage là bản tải lên do chính lần import tạo ra và chỉ bị xóa sau khi bản nén đã **xác minh HEAD + decode OK** phía server.
