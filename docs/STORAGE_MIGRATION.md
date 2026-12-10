# STORAGE_MIGRATION — Di chuyển dữ liệu & Backfill

> Kiến trúc: `STORAGE_ARCHITECTURE.md` · Cấu hình: `STORAGE_CONFIGURATION.md`

Tài liệu này gồm hai việc **độc lập**:

1. **Backfill** — gán metadata kho lưu trữ cho các ảnh ĐÃ có trên R2 (không di chuyển byte nào).
2. **Migration** — di chuyển dữ liệu thật giữa các kho (copy + verify + cập nhật DB + tùy chọn xóa nguồn).

Không có bước nào tự động chạy hàng loạt khi mở app. Backfill cần bạn chạy tay một lần sau migration 0003; migration dữ liệu chỉ chạy khi bạn chủ động tạo job trong Admin.

---

## 1. Backfill metadata cho ảnh cũ (migration 0003)

Sau khi chạy `supabase/migrations/0003_multi_storage.sql`, các row `storage_objects` cũ có `storage_provider_id = NULL`. Runtime vẫn đọc được (fallback: prefix key → provider mặc định), nhưng để counters/attribution chính xác và dùng được các tính năng DB-mode (xóa kho, browse theo kho…), hãy backfill:

```bash
bun run scripts/backfill-storage-providers.ts            # dry-run: in số lượng/bytes theo từng kho, không ghi
bun run scripts/backfill-storage-providers.ts --apply    # ghi thật + sync counters từng kho + kiểm tra lại
```

Đặc tính:

- **Idempotent**: chỉ đụng row `storage_provider_id IS NULL`; chạy lại nhiều lần an toàn (resume được nếu gián đoạn giữa chừng).
- **Không đổi object key, không đụng object trên R2/B2** — chỉ cập nhật metadata.
- Attribution theo đúng quy tắc runtime: prefix `p-<code>/` trong key (ảnh upload vào B2 ở giai đoạn env fallback) → kho đó; còn lại → provider mặc định (R2).
- Cuối quá trình tự sync `used/reserved/object_count` từ `storage_objects` cho từng kho trong DB và in bảng kiểm tra trước/sau.
- Exit code: `0` OK · `2` BLOCKED (chưa chạy migration 0003 — script in hướng dẫn chạy SQL).

Kiểm tra nhanh sau backfill trong Admin: thẻ R2 hiển thị used = toàn bộ dung lượng ảnh hiện tại, object count khớp tổng CONFIRMED.

## 2. Di chuyển dữ liệu giữa các kho (Storage Migration)

### Khi nào cần

- Kho ưu tiên đã đầy ngưỡng và bạn muốn giải phóng chỗ bằng cách chuyển bớt truyện cũ sang kho trống ( thay vì chỉ chờ upload mới spill).
- Cân bằng tải egress giữa các nhà cung cấp.
- Chuẩn bị xóa một cấu hình kho (hệ thống chặn xóa kho còn dữ liệu — phải di chuyển hết trước).

### Quy trình an toàn (đã cài trong Admin → Quản lý lưu trữ → "Di chuyển dữ liệu giữa các kho")

1. Chọn **kho nguồn**, **kho đích**, phạm vi (một truyện cụ thể hoặc toàn bộ thư viện).
2. Bấm **Xem trước (dry-run)**: hệ thống liệt kê số file/bytes sẽ chuyển, số file đã ở đích (bỏ qua), và từ chối nếu đích không đủ chỗ theo ngưỡng (`used + reserved + tổng bytes ≤ threshold`).
3. Tùy chọn **Xóa dữ liệu ở kho nguồn sau khi verify** (mặc định tắt).
4. **Tạo job và chạy**: job xử lý theo batch 25 file — mỗi file:
   - Copy (server-side CopyObject nếu cùng bucket đích/nguồn khác kho thì stream get→put),
   - **Verify**: HEAD tại đích, kích thước phải khớp nguồn từng byte,
   - Cập nhật DB (DB mode: đổi `storage_provider_id`, giữ nguyên key; env mode: đổi key có prefix ở đích + cập nhật `pages.object_key`, `mangas.cover_image_key`, `storage_objects` theo thứ tự đọc-được-ngay-cả-khi-crash-giữa-chừng),
   - Chỉ khi verify qua và bạn bật xóa nguồn: xóa bản ở nguồn.
5. Tiến độ hiển thị: files đã xong/tổng, bytes đã chuyển/tổng, số lỗi kèm chi tiết từng file. Job hỗ trợ **Tạm dừng** (hiệu lực từ batch kế), **Chạy tiếp/Resume** (tiếp tục từ cursor đã lưu), **Hủy** (không rollback các file đã chuyển — chúng đã ở trạng thái đích hợp lệ).
6. Job được lưu bền trong `storage_operations` (DB mode) nên đóng tab/debug không mất tiến độ; env mode job nằm trong RAM của tiến trình (khuyến nghị chạy migration 0003 trước khi di chuyển lượng lớn).

Upload mới trong lúc đang migration không bị ảnh hưởng: object đang được di chuyển vẫn đọc được ở cả hai kho cho tới khi pointer trong DB chuyển hẳn.

### API (cho script/automation — đều cần quyền admin)

| Method | Endpoint | Mô tả |
|---|---|---|
| POST | `/api/storage/migrations` | `{sourceProviderId, destProviderId, mangaId?, objectKeys?, deleteSource?, dryRun}` — `dryRun:true` chỉ trả plan; `false` tạo job |
| GET | `/api/storage/migrations` · `/api/storage/migrations/:id` | Danh sách / chi tiết + tiến độ |
| POST | `/api/storage/migrations/:id/run` | `{batchSize<=200}` xử lý một batch (lặp lại để chạy tiếp; job có xóa nguồn dùng destructive guard) |
| POST | `/api/storage/migrations/:id/pause` · `/resume` · `/cancel` | Điều khiển job |

### Lưu ý vận hành

- Di chuyển toàn bộ 20.000+ object là việc nặng (tốn request/egress) — thu hẹp phạm vi theo từng truyện và chạy ngoài giờ đọc cao điểm.
- B2 egress tính phí theo băng thông ra ngoài; copy B2→R2/R2→B2 đều phát sinh egress từ kho nguồn.
- Không bao giờ xóa bản nguồn khi verify thất bại: lỗi được ghi vào job (`errors`), file giữ nguyên trạng thái cũ và có thể chạy lại sau khi sửa nguyên nhân (kho offline, thiếu quyền…).
