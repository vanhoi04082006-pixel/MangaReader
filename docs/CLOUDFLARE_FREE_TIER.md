# Tận dụng dịch vụ miễn phí của Cloudflare

Tài liệu này ghi lại những dịch vụ Cloudflare miễn phí đang dùng, đã tích hợp sẵn trong code, hoặc có thể bật tiếp mà không tốn phí.

## 1. R2 Object Storage — ĐANG DÙNG

- Lưu toàn bộ media (ảnh truyện, video tập phim, thumbnail, cover).
- **Egress miễn phí** (không tính tiền băng thông tải ra) → lý do chính để mọi media phục vụ từ R2 thay vì B2.
- Miễn phí 10GB lưu trữ/kho + 1 triệu Class A + 10 triệu Class B thao tác/tháng.
- Dự án dùng 3 kho R2 (`manga-storage`, `mangareader-storage-03`, `mangareader-storage-04`).
- Kho B2 chuyển `media_purpose=read_only` (chỉ backup/phục vụ file cũ) để upload mới luôn đi R2.

## 2. Turnstile (CAPTCHA miễn phí) — ĐÃ TÍCH HỢP SẴN TRONG CODE

Chặn bot tạo tài khoản hàng loạt ở trang đăng ký.

**Code đã có:**
- Server: `src/lib/turnstile.ts` + xác minh trong `POST /api/auth/register`.
- Client: `src/features/auth/turnstile-widget.tsx` (chỉ hiện khi có site key).

**Cách bật (miễn phí):**
1. Vào Cloudflare Dashboard → **Turnstile** → Add widget (chọn domain hoặc dùng "localhost" cho dev).
2. Lấy **Site Key** và **Secret Key**.
3. Đặt env:
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<site-key>` (Vercel + `.env`)
   - `TURNSTILE_SECRET_KEY=<secret-key>` (chỉ server: Vercel + `.env`)
4. Deploy lại. Chưa đặt key thì form đăng ký chạy như hiện tại (không chặn).

## 3. Workers + Cache API — ĐÃ TRIỂN KHAI

Worker `media-cache` đã deploy tại `https://media-cache.vanhoi04082006.workers.dev` (mã nguồn: `workers/media-cache/worker.js`, deploy: `bun run scripts/deploy-media-worker.mjs`).

- Nhận `?u=<presigned R2/B2 URL>`; chỉ chấp nhận host R2/B2 và URL có chữ ký (không phải proxy mở).
- Cache theo pathname (bỏ query chữ ký) qua **Cache API** → người xem sau / lần sau hưởng cache biên, giảm request và băng thông tới kho.
- Request có `Range` (video) được chuyển tiếp nguyên vẹn, không cache.
- App dùng worker khi `MEDIA_CACHE_BASE` được đặt (ảnh bìa, trang truyện, thumbnail phim). Đã kiểm chứng thực tế: lần 1 `MISS`, lần 2 `HIT` cho cả R2 và B2.

Hạn mức miễn phí: 100.000 request/ngày. Cache hit vẫn tính request nên chỉ bọc ảnh (không bọc video).

## 4. R2 Custom Domain + Cache Rules

Nếu gắn custom domain cho bucket R2 (Cloudflare quản lý DNS):
- Bật cache cho domain đó → ảnh truyện phục vụ từ CDN.
- Với nội dung riêng tư: dùng Worker (mục 3) thay vì public bucket.

## 5. Cloudflare Web Analytics

Miễn phí, không cần cookie: thêm script beacon vào layout nếu cần theo dõi lượt xem/người dùng thực tế. Hiện chưa bật.

## Tóm tắt trạng thái

| Dịch vụ | Trạng thái |
|---|---|
| R2 (lưu trữ + egress) | ✅ đang dùng |
| Workers + Cache API | ✅ đã deploy (`media-cache`), app đang dùng |
| Turnstile | ✅ code sẵn sàng, cần tạo key để bật |
| R2 custom domain / CDN | 📋 tùy chọn (chưa có zone/domain trên tài khoản) |
| Web Analytics | 📋 tùy chọn |
