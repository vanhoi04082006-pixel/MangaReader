# STORAGE_TEST_REPORT — Kết quả kiểm thử Multi-Storage

> Ngày chạy: 10/12/2026 · Branch: `feat/multi-storage` · Môi trường: máy dev Windows, `.env` local chứa R2 thật + B2 thật (10GB free/bucket), Supabase production đang có **20.981 object CONFIRMED**.
>
> Quy ước: **PASS** = đã chạy thật và đạt · **FAIL** = chạy thật và fail · **BLOCKED** = chưa chạy được vì thiếu điều kiện ngoài code (ghi rõ) · **NOT TESTED** = chưa có bằng chứng chạy.

## 1. Kiểm thử tự động

| Hạng mục | Lệnh | Kết quả | Ghi chú |
|---|---|---|---|
| TypeScript | `bun node_modules/typescript/bin/tsc --noEmit` (lệnh `bun run typecheck` tương đương; môi trường local thiếu `.bin` shim nên gọi trực tiếp) | **PASS** (exit 0) | Sau khi sửa các lỗi type của đợt đầu (PostgREST dynamic-select, S3 send typing…) |
| Lint | `eslint .` toàn repo | **PASS** (exit 0) | Không còn lỗi mới/cũ |
| Unit cũ (regression) | `bun test tests/unit.test.ts` | **98 pass / 3 fail** | 3 fail thuộc `parseSqliteUrl`/`resolveSqliteFile` — **đã tồn tại trên `main` sạch** (chạy lại trên cây sạch: 97 pass/3 fail, đúng 3 test đó). Không phải regression của đợt này. Block test quota cũ đã được cập nhật sang semantics mới (100GB → ngưỡng theo kho) và pass |
| Unit mới (storage) | `bun test tests/storage-unit.test.ts` | **PASS 27/27** | Router 5 chiến lược + quota/reserved, status 70/85/95%, ledger đồng thời + TTL, AES-GCM roundtrip/tamper/sai khóa, SSRF guard (localhost/metadata/IP private/port lạ), adapter ký URL offline + retry/normalize lỗi, prefix attribution |
| Unit gộp 2 file | `bun test tests/storage-unit.test.ts tests/unit.test.ts` | **125 pass / 3 fail** (3 fail cũ ở trên) | Kiểm chứng không rò rỉ env giữa các file |
| Production build | `next build` + `scripts/build-standalone.mjs` | **PASS** | 29 route cũ + 12 route storage mới đều compile; standalone copy OK |
| Integration — storage thật | `STORAGE_REAL_TESTS=1 bun test tests/storage-integration.test.ts` | **PASS 2/2** | (a) PUT/HEAD/presigned-GET/list/copy/delete trên R2 **và** B2 + copy liên kho + dọn dẹp sạch; (b) routing: ép ngưỡng R2 thấp hơn dung lượng thật → slot chọn **B2** với key prefix `p-backblaze-b2/…`; ép cả hai kho đầy → **507** như thiết kế |
| Integration — mặc định | `bun test tests/storage-integration.test.ts` (không có env) | **SKIP 2** kèm cảnh báo rõ ràng | Đúng thiết kế: không bao giờ báo PASS giả khi thiếu credentials |
| Smoke script độc lập | `bun run scripts/test-storage-providers.ts` | **PASS toàn bộ (14 check)** | R2: testConnection/HEAD/GET/list/copy-cùng-kho; B2: tương tự; copy R2→B2 + đọc lại; xóa sạch cả hai bucket (verify list rỗng theo prefix test) |
| App integration cũ | `bun test tests/integration.test.ts` (cần dev server + `ADMIN_PASSWORD`) | **BLOCKED** | `.env` local không còn `ADMIN_PASSWORD` (đã xóa sau bootstrap theo đúng hướng dẫn bảo mật của dự án) nên không đăng nhập admin thật được. Đây là giới hạn điều kiện, không phải kết quả pass |
| Dev server smoke | `bun run dev:win` → `GET /api/health`, `GET /api/storage/providers` chưa đăng nhập | **PASS** | health 200 `{"status":"ok"}`; providers trả **401** (auth guard hoạt động với route mới) |
| Backfill (chưa chạy migration 0003) | `bun run scripts/backfill-storage-providers.ts` | **BLOCKED (đúng thiết kế, exit 2)** | Script phát hiện thiếu bảng/cột, in hướng dẫn chạy `0003_multi_storage.sql`, không ghi gì |

## 2. Ma trận nghiệm thu theo yêu cầu (mục 20 của nhiệm vụ)

| Yêu cầu | Trạng thái | Bằng chứng / ghi chú |
|---|---|---|
| R2 và B2 hoạt động đồng thời | **PASS** | Smoke + integration thật trên cả hai bucket (đọc/ghi/copy/xóa) |
| Tổng hạn mức hai kho hiển thị chính xác | **PASS (code)** | Overview cộng `free_quota/threshold` từ cấu hình từng kho (mặc định 10GB + 9,5GB mỗi kho); hardcode 100GB đã bị loại khỏi `env.ts`, `storage-service.ts`, stats route, dashboard, `/api/auth/me`, QuotaBar |
| Không còn giới hạn 100GB hardcode | **PASS** | `grep` toàn repo: chỉ còn nhắc trong comment/docs lịch sử; `STORAGE_QUOTA_GB` bị bỏ qua hoàn toàn (có test) |
| Tự động chuyển kho khi đạt ngưỡng | **PASS** | Integration routing test ép R2 đầy → chọn B2; unit test priority-fill/spill; tất cả đầy → 507 (có test) |
| Thêm kho qua Admin không sửa code | **PASS (API/UI) — lưu bền cần migration 0003** | Form + API create/test-connection đã nối thật; khi chưa có bảng `storage_providers`, API trả 503 kèm hướng dẫn thay vì lưu giả. **BLOCKED** phần lưu DB tới khi bạn chạy SQL 0003 |
| Ảnh cũ vẫn hoạt động | **PASS (không di chuyển/đổi key)** | Toàn bộ 20.981 object giữ nguyên key/bucket R2; resolution fallback về provider mặc định. Chưa kiểm tra bằng browser đăng nhập thật (xem mục BLOCKED ở trên) nhưng đường đọc (presigned GET theo provider) đã được kiểm chứng ở tầng adapter/manager với dữ liệu test |
| Private bucket an toàn | **PASS** | B2 giữ private; đọc bằng presigned GET ngắn hạn sinh mỗi request, không lưu URL vào DB, có Cache-Control; không có đường nào public bucket |
| Không lộ credentials | **PASS** | DTO chỉ chứa masked key; secret chỉ nằm trong `.env` (gitignored) hoặc cột đã mã hóa AES-GCM; đã kiểm tra diff trước commit không chứa secret |
| Không mất dữ liệu | **PASS** | Không có lệnh xóa hàng loạt nào được chạy; object test tự tạo đã xóa sạch (verify list rỗng); DB chỉ đọc trong các test |
| Không dùng mock data trên UI | **PASS** | Mọi số liệu trên Storage Manager lấy từ API thật |
| Không lỗi TypeScript / lint | **PASS** | Xem bảng trên |
| Production build | **PASS** | `next build` + standalone copy |
| Test liên quan có kết quả rõ ràng | **PASS** | File này |

## 3. Chưa kiểm chứng được (cần điều kiện của bạn)

1. **DB mode end-to-end** (lưu provider trong DB, RPC reserve atomic, backfill `--apply`, CRUD kho qua UI với dữ liệu bền, migration job xuyên restart): **BLOCKED** tới khi chạy `supabase/migrations/0003_multi_storage.sql` trên Supabase rồi chạy lại backfill. Sau đó có thể kiểm chứng tiếp bằng vài thao tác tay trong Admin (thêm kho test → xóa) — không cần dữ liệu lớn.
2. **App-level E2E bằng tài khoản admin thật** (đăng nhập → upload truyện → đọc truyện từ B2 → truyện trộn nhiều kho): **BLOCKED** vì `.env` không có `ADMIN_PASSWORD` (đúng chủ đích bảo mật). Nếu muốn chạy `tests/integration.test.ts`, đặt tạm `ADMIN_PASSWORD` là mật khẩu Supabase Auth hiện tại của admin vào `.env` local, chạy, rồi xóa lại.
3. **Upload trực tiếp từ browser lên B2**: phụ thuộc CORS của bucket B2 (cấu hình phía Backblaze, ngoài code). Đường presigned PUT đã được kiểm chứng ở tầng ký URL + lệnh PUT tương đương bằng adapter; luồng qua UI sẽ fallback proxy ≤4MB tới khi bật CORS cho B2.
4. **Migration job qua UI với dữ liệu thật**: cơ chế copy/verify đã PASS ở tầng adapter/manager; job orchestration (batch/pause/resume) được bao phủ bởi typecheck + logic dùng chung đường copy đó, nhưng chưa chạy job hoàn chỉnh trên API vì cần (1) và (2).
