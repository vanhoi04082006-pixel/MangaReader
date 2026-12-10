# STORAGE_ARCHITECTURE — Kiến trúc Multi-Storage của MangaReader

> Trạng thái: đã triển khai trên branch `feat/multi-storage`. Tài liệu cấu hình/vận hành: `STORAGE_CONFIGURATION.md`; di chuyển dữ liệu: `STORAGE_MIGRATION.md`; kết quả kiểm thử: `STORAGE_TEST_REPORT.md`.

## 1. Vì sao 100GB cũ là sai — và phân biệt 4 khái niệm dung lượng

Trước nâng cấp, app dùng **một con số duy nhất** `STORAGE_QUOTA_GB` (mặc định 100) ở hai nơi: `src/lib/env.ts` (`storageQuotaBytes`) và `src/services/storage-service.ts` (dòng ghi đè `quotaBytes: 100 * 1024 * 1024 * 1024`). Đó là *giới hạn do app tự đặt*, không liên quan hạn mức thật của nhà cung cấp (Cloudflare R2 free tier = 10GB). Hệ mới tách bạch:

| Khái niệm | Ý nghĩa | Nguồn sự thật |
|---|---|---|
| **Free quota** (hạn mức miễn phí) | Dung lượng miễn phí nhà cung cấp cấp | `free_quota_bytes` của provider (mặc định 10GB mỗi kho) |
| **Configured quota** (hạn mức cấu hình) | Giới hạn app cho phép khai thác trên kho đó | `quota_bytes` (mặc định = free quota), sửa được trong Admin |
| **Upload threshold** (ngưỡng ngừng nhận) | Ngưỡng dừng nhận upload *mới* vào kho, chuyển kho kế tiếp | `threshold_bytes` (mặc định 9,5GB = 95% của 10GB) |
| **Used / Reserved** | Đã dùng thật / đang giữ chỗ cho upload PENDING | Tính từ `storage_objects` (ground truth) + counters trong DB duy trì bởi RPC |

Cảnh báo hiển thị theo % của configured quota: **≥70%** thông báo (warning), **≥85%** sắp đầy (nearly full), chạm threshold = đầy (full, không nhận upload mới). Các ngưỡng này suy ra từ cấu hình từng kho — sửa threshold trong Admin sẽ đổi ngay hành vi.

> ⚠️ Giới hạn phía app **không đảm bảo tuyệt đối không phát sinh hóa đơn**: object versions cũ (B2 lifecycle "Keep all versions"), multipart upload dở dang, dữ liệu ngoài app quản lý… nằm ngoài tầm kiểm soát của app. Phần "Trên bucket (đã quét)" trong Admin giúp đối chiếu managed vs thực tế trên bucket.

## 2. Kiến trúc trước và sau

**Trước:** mọi ảnh → một bucket R2 qua `src/lib/r2.ts`; quota toàn cục 100GB; trang Storage chỉ nói về một bucket.

**Sau:** mọi thao tác ảnh đi qua `StorageManager` (`src/lib/storage/manager.ts`), chọn kho qua `StorageRouter` thuần túy, thực thi qua adapter S3 generic. `src/lib/r2.ts` chỉ còn là shim tương thích ngược (scripts cũ vẫn chạy).

```
                    ┌────────────────────────── Admin UI (Storage Manager) ──────────────────────────┐
                    │  Tổng quan · Provider cards · Thêm/Sửa kho · Test · Sync · Browse · Logs · Migration │
                    └──────────────────────────────────────────┬───────────────────────────────────────┘
                                                               │  /api/storage/* (requireAdmin*)
┌──────────────┐   acquireUploadSlot    ┌──────────────────────▼──────────────────────┐
│ presign      │ ─────────────────────▶ │              StorageManager                 │
│ presign-batch│                        │  reserve/confirm/release · presign · head   │
│ direct (PUT) │ ◀──── provider ─────── │  delete theo nhóm · copy · sync · health    │
└──────┬───────┘                        └───────┬──────────────────┬──────────────────┘
       │ PUT trực tiếp (presigned)               │                  │
       │                                         │        ┌─────────▼─────────┐
       ▼                                         │        │ StorageRegistry   │  DB (PostgREST) ⇄ env fallback
┌─────────────┐                                  │        │ probe DB mode ·   │
│ Browser     │                                  │        │ seed env providers│
└─────────────┘                                  │        │ credentials (EC)  │
                                                 │        └───────────────────┘
       ┌─────────────────────────────────────────▼──────────┐
       │ GenericS3Adapter (1 implementation dùng chung)     │
       │  cloudflare-r2 │ backblaze-b2 │ amazon-s3 │ s3-compatible │
       └──────┬───────────────────────────────┬──────────────┘
              ▼                               ▼
     Cloudflare R2                  Backblaze B2 (private)
     manga-storage                  mangareader-storage-02 · us-east-005
```

Reader/cover: mỗi object được ký presigned GET **từ đúng bucket chứa nó** (signed URL sinh mới mỗi request, không lưu DB), kèm `ResponseCacheControl: private, max-age=86400` → trình duyệt cache theo URL, giảm egress mà không cần biến API server thành image proxy. Upload PUT cũng được gắn `Cache-Control: private, max-age=604800` như trước.

## 3. Các thành phần (`src/lib/storage/`)

| File | Vai trò |
|---|---|
| `types.ts` | Hợp đồng `StorageProviderAdapter`, `ProviderConnectionConfig`, strategy/status types, `StorageProviderError` đã chuẩn hóa mã lỗi (`AUTH_FAILED`, `BUCKET_NOT_FOUND`, `RATE_LIMITED`…) |
| `s3-adapter.ts` | **Một** implementation S3 dùng chung cho R2/B2/S3/generic: presign PUT/GET, PUT (buffer + stream), GET stream, HEAD, delete batch, copy cùng bucket, list phân trang, testConnection (HeadBucket). Retry có backoff chỉ cho lỗi tạm thời (5xx/429/timeout/mạng), không retry lỗi auth. Thêm provider S3-compatible mới = thêm cấu hình, không sửa logic |
| `router.ts` | Logic **thuần** (unit test không IO): `selectProvider` với 5 chiến lược, `canFit`/`availableBytes` tính cả reserved, `computeProviderStatus` (70/85/95%), `InMemoryReservationLedger` (chống tràn khi reserve đồng thời trong 1 process) |
| `crypto.ts` | Mã hóa credentials bằng AES-256-GCM (`v1:<iv>:<tag>:<ct>`), khóa từ `STORAGE_ENCRYPTION_KEY`; sai khóa/sửa ciphertext → throw; `maskSecret` che 4 ký tự đầu khi hiển thị |
| `endpoint.ts` | Chống SSRF khi admin nhập endpoint tùy ý: bắt buộc https (dev cho http), chặn credentials trong URL, IP/hostname private/loopback/link-local/cloud-metadata, port lạ, và resolve DNS để chặn hostname trỏ IP nội bộ |
| `registry.ts` | `StorageProviderRegistry`: đọc provider từ DB (PostgREST) hoặc tổng hợp từ env; tự seed provider env vào DB khi bảng đã có; credential resolution (env hoặc giải mã DB); adapter cache; probe DB mode (pattern `mangaSupportsSourceUrl` sẵn có); attribution object→provider; strategy lưu ở `app_config.storage_strategy` |
| `manager.ts` | `StorageManager`: `acquireUploadSlot` (chọn kho + reserve atomic/RPC hoặc ledger), `confirmFinalizedObjects`, presign/head/put/delete-theo-nhóm/copy-liên-kho, tính usage từ `storage_objects`, `syncProviderUsage`, `checkProviderHealth`, `logOperation`, DTO/overview cho UI |
| `migration.ts` | `StorageMigrationService`: lập plan (dry-run), job theo batch (copy → verify size → cập nhật DB → xóa nguồn nếu được phép), pause/resume/cancel, tồn tại bền trong `storage_operations` (DB mode) hoặc memory (env mode) |
| `r2-shim.ts` | Shim giữ nguyên API cũ của `lib/r2.ts` trên nền manager |

## 4. Chọn kho & reserve dung lượng (chống race)

`acquireUploadSlot(size)`:

1. Lấy danh sách provider + usage (đã dùng + đã reserve) **tươi từ `storage_objects`**, cộng reserve tạm trong tiến trình (env mode).
2. Strategy mặc định **priority-fill**: kho priority nhỏ nhất còn `used + reserved + size ≤ threshold`, enabled, không read-only, health không phải error. Các strategy khác: round-robin (xoay vòng), least-used (% dùng thấp nhất), max-available (trống tuyệt đối nhiều nhất), manual (`storageProviderId` — chỉ định kho, **không** tự spill).
3. Reserve: DB mode gọi RPC `storage_reserve` — `UPDATE … WHERE used+reserved+bytes ≤ threshold` là atomic ở Postgres nên nhiều request song song không thể cùng vượt ngưỡng. Env mode (chưa chạy migration) dùng ledger trong tiến trình + tính cả PENDING rows trong DB; ledger có TTL 30 phút để request ở process khác không kẹt chỗ vĩnh viễn (đánh đổi: bảo vệ yếu hơn DB mode — xem ghi chú migration).
4. Presign insert row PENDING (gắn `storage_provider_id` nếu DB mode); lỗi ở bất kỳ bước nào sau reserve → `release()` nhả chỗ ngay.
5. Finalize (trang/bìa) xác minh HEAD trên **đúng bucket** rồi `confirmFinalizedObjects` chuyển reserved→used (chỉ cho object vừa chuyển từ PENDING, finalize lại không cộng trùng).
6. Xóa: counters được trừ tại thời điểm đánh dấu `DELETE_PENDING` qua helper dùng chung `markDeletePending` (CONFIRMED→used−, PENDING→reserved−), bất kể xóa vật lý thành công hay chờ retry.

Không tự động fallback sang kho khác sau khi đã ghi một phần thành công ở bất cứ khâu nào (PUT thành công mà DB ghi lỗi → row PENDING giữ tham chiếu, cleanup xử lý; không tạo file trùng vì object key sinh một lần ở presign và retry upload dùng lại cùng key/URL ký lại theo key đó).

## 5. Hai chế độ: DB mode & env fallback (tương thích ngược)

| | Env fallback (trước migration 0003) | DB mode (sau migration 0003) |
|---|---|---|
| Nguồn provider | `R2_*` luôn có; `B2_*` khi đã khai đủ bucket + credentials | Bảng `storage_providers`; env provider được seed vào DB (theo `code`) |
| Attribution object→kho | Prefix key `p-<code>/…` cho upload vào kho không mặc định; object cũ (không prefix) = R2 mặc định | `storage_objects.storage_provider_id` (prefix chỉ là fallback cho row NULL) |
| Reserve | Ledger trong tiến trình + PENDING sums từ DB | RPC atomic trong Postgres |
| Thêm kho từ Admin | Chưa lưu được (API trả 503 kèm hướng dẫn) | Lưu DB, credentials AES-256-GCM |
| Migration giữa các kho | Đổi key có prefix + cập nhật `pages`/`mangas`/`storage_objects` theo thứ tự an toàn | Giữ nguyên key, chỉ đổi `storage_provider_id` + counters |
| Ghi chú | Đủ dùng cho dev/single-instance; nhiều instance song song có cửa sổ race nhỏ ở bước check→insert | Khuyến nghị cho production |

Cả hai chế độ đều **không đổi object key của ảnh cũ, không di chuyển dữ liệu cũ**: 20.981 object CONFIRMED hiện tại tiếp tục đọc qua R2 như trước (provider mặc định), tiến độ đọc/yêu thích không bị ảnh hưởng.

## 6. Bảo mật

- Toàn bộ API storage quản trị nằm sau `requireAdmin*` (gồm destructive guard cho xóa kho / chạy migration có xóa nguồn) + rate limit riêng (`storageAdmin`, `storageTest`).
- Credentials: **không bao giờ** trả plaintext qua API (DTO chỉ có `accessKeyMasked` dạng `••••` + 4 ký tự cuối của access key id), không log, không nằm trong source. Kho lưu DB dùng AES-256-GCM với `STORAGE_ENCRYPTION_KEY`; kho seed từ env lấy credentials trực tiếp từ biến môi trường lúc runtime.
- Endpoint do admin nhập được validate chống SSRF (`endpoint.ts`) ở cả test-connection lẫn tạo kho.
- RLS trên `storage_providers`/`storage_operations`: admin-only như các bảng khác (app server dùng service_role bypass — ranh giới thật vẫn là `requireAdmin`).
- Bucket B2 giữ **Private**: đọc qua presigned GET ngắn hạn sinh tại request, không public bucket, không lưu signed URL vào DB.

## 7. Giới hạn đã biết

- Dung lượng "used" của app = tổng file_size các object app quản lý. Dung lượng bị tính phí thật từ nhà cung cấp có thể cao hơn (versions cũ, multipart dang dở, object ngoài app) — Admin có chức năng **Quét bucket** để đối chiếu, và sync ghi cả hai con số.
- Egress/request chi phí: presigned GET trực tiếp browser→provider nên API server không thành bottleneck; chưa có CDN trung gian riêng (Cache-Control trên signed URL tận dụng cache trình duyệt). Nếu sau này cần giảm request tới B2 hơn nữa, có thể đặt Cloudflare phía trước endpoint B2 public-read qua một hostname riêng — ngoài phạm vi đợt này.
- ABORT multipart: luồng upload hiện tại của app là single-PUT (≤100MB) nên không phát sinh multipart; copy liên kho dùng stream get→put với ContentLength đã biết từ HEAD.
