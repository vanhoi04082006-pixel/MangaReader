# VIDEO_WORKER_SETUP — Chạy Local Video Processing Worker

> ⚠️ **ĐÃ NGỪNG SỬ DỤNG:** worker đã bị gỡ khỏi codebase theo quyết định vận hành (upload trực tiếp không nén). `scripts/video-worker.ts`, các API `/api/video/worker/**` và trang Hàng đợi xử lý không còn tồn tại; bảng `video_processing_jobs` trong DB được giữ nguyên làm lịch sử. Tài liệu này chỉ còn giá trị tham khảo lịch sử.

Worker nén video **không chạy trên Vercel** (encoding dài bị giới hạn thời gian của serverless). Nó chạy trên máy của bạn (Windows này là đủ), giao tiếp với API bằng token riêng, tải staging từ storage và đẩy bản đã nén lên lại — **không cần credential storage nào trong worker**.

## 1. Yêu cầu

- [Bun](https://bun.sh) (đã có trên máy này)
- FFmpeg + FFprobe (đã kiểm chứng trên máy này: FFmpeg 9.0.1 bản Gyan full, có `libsvtav1`, `libopus`, `libx264`)
  - Cài mới nếu cần: `winget install Gyan.FFmpeg` (Windows) rồi mở terminal mới để PATH cập nhật.
- Đủ dung lượng trống tạm: worker cần chỗ cho file gốc + file nén cùng lúc trong thư mục tạm.

## 2. Cấu hình token (bắt buộc, phải khớp 2 phía)

1. Tạo một chuỗi ngẫu nhiên dài (ví dụ 64 ký tự hex).
2. Đặt trên **server**: biến `VIDEO_WORKER_TOKEN` (Vercel → Settings → Environment Variables nếu worker gọi production; hoặc `.env` local nếu worker gọi `localhost:3000`).
3. Đặt trong **`.env` của máy chạy worker** cùng giá trị (file `.env` của repo này đã có sẵn một token do tôi sinh và đã đặt lên Vercel production kèm đợt preview — chỉ dùng lại khi bạn chạy worker trỏ vào production API).

> Token chỉ được gửi qua header `x-worker-token` (HTTPS ở production). Thiếu/sai token → API trả 401 và worker tự dừng với thông báo rõ ràng.

## 3. Chạy worker

```powershell
# Mặc định: nối API production, 1 job tại một thời điểm
bun run worker:video

# Nối API local (dev server đang chạy :3000)
$env:API_BASE_URL="http://localhost:3000"; bun run worker:video
```

Biến env tùy chọn:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `API_BASE_URL` | `http://localhost:3000` | Gốc API (dev local hoặc `https://mangareader-chi.vercel.app`) |
| `VIDEO_WORKER_ID` | hostname | Định danh worker trong lease/log |
| `VIDEO_WORKER_CONCURRENCY` | `1` | Số job song song — máy yếu giữ 1 |
| `VIDEO_WORKER_POLL_MS` | `5000` | Tần suất hỏi job mới |
| `FFMPEG_PATH` / `FFPROBE_PATH` | `ffmpeg` / `ffprobe` | Đường dẫn tuyệt đối tới binary khi không có trong PATH |
| `VIDEO_TEMP_DIR` | thư mục tạm hệ thống | Nơi chứa file tải xuống/đang nén (tự dọn theo từng job) |

## 4. Vòng đời job & khả năng chịu lỗi

- Claim nguyên tử (server chỉ cho đúng 1 worker nhận mỗi job, lease 15 phút gia hạn theo tiến độ).
- Worker chết giữa chừng → lease hết hạn → server tự đưa job về QUEUED (tối đa 3 lần tự động, sau đó FAILED với lý do rõ ràng).
- Hủy job từ Admin: worker nhận cờ `cancelled` ở lần báo tiến độ kế và dừng FFmpeg ngay, dọn file tạm.
- Lỗi encode/upload tạm thời → báo fail về server → tự requeue tối đa 3 lần; quá 3 → FAILED, admin bấm “Thử lại” ở Hàng đợi xử lý.
- File tạm từng job bị xóa trong `finally` (kể cả khi lỗi/hủy).

## 5. Bảo mật khi gọi FFmpeg

- Worker spawn FFmpeg bằng **danh sách tham số (argv)** — không qua shell; tên file do người dùng đặt chỉ tồn tại dưới dạng đường dẫn tạm do worker sinh (`input.<ext>`), không bao giờ chèn thẳng vào command line.
- Worker không giữ credential R2/B2 nào: tải lên/tải xuống đều qua presigned URL do server cấp ngắn hạn (kèm quota reserve phía server).
- Log worker không in token hay URL đã ký.
