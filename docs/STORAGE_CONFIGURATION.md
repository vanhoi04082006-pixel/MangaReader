# STORAGE_CONFIGURATION — Cấu hình Multi-Storage (R2 + B2 + …)

> Kiến trúc tổng thể: `STORAGE_ARCHITECTURE.md`. Di chuyển dữ liệu: `STORAGE_MIGRATION.md`.

## 1. Biến môi trường

### Cloudflare R2 (kho 1 — giữ nguyên cấu hình cũ)

```env
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=manga-storage
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
# Hạn mức miễn phí và ngưỡng ngừng nhận upload mới (GB = GiB):
R2_FREE_QUOTA_GB=10
R2_MAX_STORAGE_GB=9.5
```

### Backblaze B2 (kho 2 — private bucket)

```env
B2_BUCKET_ID=<bucket-id>
B2_BUCKET_NAME=mangareader-storage-02
B2_ENDPOINT=https://s3.us-east-005.backblazeb2.com
B2_REGION=us-east-005
B2_ACCESS_KEY_ID=<application-key-id>
B2_SECRET_ACCESS_KEY=<application-key>
B2_FREE_QUOTA_GB=10
B2_MAX_STORAGE_GB=9.5
```

Thông tin bucket hiện tại: tên `mangareader-storage-02`, ID `32bf4a314dc059e0a8230415`, Type **Private**, Encryption Enabled, endpoint `s3.us-east-005.backblazeb2.com`, region `us-east-005`. App Key tạo riêng cho MangaReader (chỉ quyền với bucket này) — **không hardcode key vào source**, chỉ đặt trong `.env` (đã gitignore) hoặc cấu hình qua Admin UI (sẽ được mã hóa khi lưu DB).

### Toàn cục multi-storage

```env
# Chiến lược phân phối mặc định khi khởi động (đổi được trong Admin, ưu tiên cấu hình Admin):
# priority-fill | round-robin | least-used | max-available | manual
STORAGE_STRATEGY=priority-fill

# Khóa AES-256-GCM để mã hóa credentials khi thêm kho qua Admin UI (bắt buộc chỉ khi dùng DB mode + thêm kho qua UI):
# Tạo bằng: openssl rand -hex 32
# QUAN TRỌNG: không đổi khóa sau khi đã có credentials được mã hóa bằng khóa cũ.
STORAGE_ENCRYPTION_KEY=<random-64-hex-chars>
```

Biến cũ `STORAGE_QUOTA_GB` **không còn được dùng** (trước đây mặc định 100 — là giới hạn app tự đặt, không phải hạn mức thật). Dashboard/sidebar/header giờ hiển thị tổng **ngưỡng** của các kho đang bật.

## 2. CORS cho upload trực tiếp (presigned PUT)

- **R2:** như trước — bucket R2 cần CORS cho phép origin production + `http://localhost:3000`, method `PUT/GET/HEAD`. Chưa có CORS thì upload tự fallback qua proxy server (giới hạn 4MB/ảnh).
- **B2:** tương tự, cần cấu hình CORS cho bucket B2 (B2 Console → bucket → CORS, hoặc API `b2_set_cors_rules` với `corsRules` cho phép `PUT/GET/HEAD` từ các origin của app). Chưa cấu hình CORS thì ảnh rơi vào B2 vẫn upload được qua proxy ≤4MB; file lớn hơn sẽ báo lỗi và engine thử lại — hãy cấu hình CORS cho B2 tương tự R2 để upload trực tiếp file lớn.

Private bucket + presigned URL không mâu thuẫn với CORS: CORS chỉ ảnh hưởng request từ browser; presigned GET do server ký vẫn hoạt động kể cả khi đọc từ <img> (no-cors load).

## 3. Chạy migration 0003 (để dùng DB mode đầy đủ)

1. Mở **Supabase Dashboard → SQL Editor**.
2. Dán toàn bộ `supabase/migrations/0003_multi_storage.sql` → **Run** (idempotent, không đụng dữ liệu hiện có).
3. Đặt `STORAGE_ENCRYPTION_KEY` vào `.env` (và env của Vercel nếu deploy).
4. Chạy backfill (dry-run trước):
   ```bash
   bun run scripts/backfill-storage-providers.ts            # xem trước
   bun run scripts/backfill-storage-providers.ts --apply    # gán provider cho ảnh cũ + sync counters
   ```
5. Mở lại **Quản lý lưu trữ**: banner "env fallback" biến mất, nút Thêm/Sửa/Xóa kho hoạt động và lưu bền trong DB.

Trước khi chạy migration, app vẫn hoạt động bình thường ở env fallback (R2 mặc định + B2 theo `B2_*`), ảnh cũ đọc như cũ.

## 4. Thêm kho mới từ Admin (không sửa code)

Vào **Quản lý lưu trữ → Thêm kho**:

1. Nhập Tên kho, Loại provider (Cloudflare R2 / Backblaze B2 / Amazon S3 / S3-compatible — gồm MinIO, Oracle Object Storage qua endpoint S3 API và mọi S3-compatible khác), Bucket, Endpoint, Region, Access Key ID, Secret Access Key.
2. Nhập dung lượng theo GB: Free tier, Hạn mức cấu hình, Ngưỡng ngừng upload (mặc định 10 / 10 / 9,5), Priority (số nhỏ = ưu tiên cao), bật/tắt, chỉ-đọc.
3. Bấm **Kiểm tra kết nối** — server thử HeadBucket bằng chính credentials vừa nhập (endpoint được kiểm tra chống SSRF). Lỗi auth trả 401, thiếu bucket trả 404, lỗi mạng/provider trả 502 với mã rõ ràng.
4. **Thêm kho** — credentials được mã hóa AES-256-GCM rồi mới lưu DB; API không bao giờ trả lại secret (chỉ `••••` + 4 ký tự cuối của Access Key ID).

Kho seed từ env (`credential_source=env`, ví dụ R2/B2 khai trong `.env`) sửa được ngưỡng/priority/bật-tắt ngay trên UI, nhưng bucket/endpoint/credentials sửa trong `.env` (UI sẽ chặn kèm thông báo rõ ràng) — tránh lệch cấu hình giữa code và DB.

Xóa cấu hình kho: bị chặn (409) nếu còn object tham chiếu kho đó — hãy di chuyển hết dữ liệu trước (Admin → Di chuyển dữ liệu).

## 5. Chiến lược phân phối (Storage Strategy)

Đặt tại Admin (lưu ở `app_config.storage_strategy`, ghi đè `STORAGE_STRATEGY`):

| Chiến lược | Hành vi |
|---|---|
| `priority-fill` (mặc định) | Đổ đầy kho priority thấp nhất còn trống theo ngưỡng, đầy thì sang kho kế tiếp |
| `round-robin` | Luân phiên các kho còn trống |
| `least-used` | Chọn kho có % dung lượng dùng thấp nhất |
| `max-available` | Chọn kho còn trống tuyệt đối nhiều nhất |
| `manual` | Chỉ upload khi client chỉ định `storageProviderId` (id hoặc code) — kho đầy thì từ chối, không tự spill |

Upload từng request có thể ghi đè bằng `storageProviderId` trong body presign (manual selection) — hữu ích cho import chủ đích vào một kho cụ thể.

## 6. Ngưỡng cảnh báo theo dung lượng

Theo % của **hạn mức cấu hình** từng kho: ≥70% cảnh báo (warning), ≥85% sắp đầy (nearly full), used+reserved ≥ ngưỡng dừng = đầy (full, không nhận upload mới). Các phần trăm này là quy ước hiển thị; ngưỡng cứng duy nhất ở tầng ghi là `thresholdBytes` từng kho (sửa được trong Admin).

## 7. Đồng bộ dung lượng

- Số tay trên UI tính từ `storage_objects` (ground truth của app) — cập nhật gần thời gian thực theo upload/xóa, cache 30s.
- Nút **Đồng bộ**: ghi lại `used/reserved/object_count` vào DB từ `storage_objects` (sửa trôi số nếu có).
- Nút **Quét bucket**: liệt kê toàn bộ object trên bucket (tốn request — chỉ chạy tay khi cần), lưu `bucketBytes/bucketObjectCount` để đối chiếu phần ngoài quản lý (versions, multipart dở, object lạ). Trang Admin **không** tự quét bucket mỗi lần mở.

## 8. Xử lý sự cố thường gặp

| Triệu chứng | Nguyên nhân hay gặp | Cách xử lý |
|---|---|---|
| Banner "env fallback" không biến mất | Chưa chạy migration 0003 | Chạy SQL ở mục 3 |
| Thêm kho báo `STORAGE_ENCRYPTION_KEY` | Chưa đặt khóa 32 byte hợp lệ | Đặt `STORAGE_ENCRYPTION_KEY` (hex 64 ký tự) |
| Test kết nối 401 | Sai Access/Secret hoặc key không có quyền bucket | Tạo lại App Key đúng bucket, kiểm tra quyền |
| Test kết nối 404 | Sai tên bucket/endpoint/region | Kiểm tra bucket tồn tại ở đúng endpoint |
| Upload kho B2 báo CORS | Bucket B2 chưa có CORS cho origin | Cấu hình CORS B2 như mục 2 (hoặc chấp nhận proxy ≤4MB) |
| Upload bị 507 "tất cả kho đã đầy" | Mọi kho đạt ngưỡng dừng | Dọn dẹp file mồ côi, tăng ngưỡng (Admin), hoặc thêm kho |
| Ảnh B2 không hiện trong khi đọc | Thường do thiếu quyền đọc của App Key sau khi rotate | Kiểm tra lại credentials của kho trong Admin (.env nếu kho env) |
