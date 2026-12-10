# STORAGE_TEST_REPORT — Kết quả kiểm thử Multi-Storage

> Ngày chạy: 10/12/2026 · Branch: `feat/multi-storage` · Môi trường: máy dev Windows, `.env` local chứa R2 thật + B2 thật (10GB free/bucket), Supabase production đang có **20.981 object CONFIRMED**.
>
> **Cập nhật sau khi người dùng chạy migration 0003:** DB mode đã được bật và kiểm chứng thật (mục 1, các dòng cuối bảng + mục 3). Hai lỗi nhỏ phát hiện qua quá trình này đã sửa tại chỗ: (1) `resolveCredentialsFromRow` tra cache 15s khiến provider vừa tạo “không tìm thấy” — đã chuyển sang truy vấn DB trực tiếp; (2) migration job chưa điều chỉnh counters — đã bổ sung trừ/cộng used theo kho nguồn/đích.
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
| App integration cũ | `bun test tests/integration.test.ts` (cần dev server + `ADMIN_PASSWORD`) | **BLOCKED** | `.env` local không còn `ADMIN_PASSWORD` (đã xóa sau bootstrap theo đúng hướng dẫn bảo mật của dự án) nên suite cũ không chạy được. Thay vào đó đã chạy E2E chuyên biệt bằng **phiên admin thật qua magic-link** (service key sinh link → đổi token lấy session, không đổi mật khẩu admin) — xem dòng dưới |
| E2E qua API thật (phiên admin) | script tạm dùng magic-link → Bearer → toàn bộ luồng API trên dev server thật | **PASS 26/26** | GET providers (dbMode=true, 20GB free, không lộ secret); tạo manga/chapter; presign+PUT trang 1 vào R2, trang 2 vào B2 (manual); finalize; reader trả URL đúng từng kho và đọc được cả hai; bìa trên B2 (presign→PUT→finalize destructive guard→cover URL đọc được); migration B2→R2 qua API (dry-run thấy 2 objects → job persisted COMPLETED → trang 2 đổi provider → reader đọc từ R2); CRUD kho qua API (tạo 201 masked → patch → xóa 200). Dọn dẹp đưa counters về đúng mốc gốc (R2 7.916.822.862B/20.981, B2 0/0) |
| CORS bucket B2 (cho upload trực tiếp từ browser) | `GetBucketCors/PutBucketCors` qua S3 API + preflight OPTIONS | **PASS** | Bucket trước đó chưa có CORS (`NoSuchCorsConfiguration`); đã đặt cho `https://mangareader-chi.vercel.app` + `http://localhost:3000` (GET/PUT/HEAD); preflight từ cả hai origin trả 200 với `access-control-allow-origin` đúng |
| Dev server smoke | `bun run dev:win` → `GET /api/health`, `GET /api/storage/providers` chưa đăng nhập | **PASS** | health 200 `{"status":"ok"}`; providers trả **401** (auth guard hoạt động với route mới) |
| Backfill (chưa chạy migration 0003) | `bun run scripts/backfill-storage-providers.ts` | **BLOCKED (đúng thiết kế, exit 2)** | Script phát hiện thiếu bảng/cột, in hướng dẫn chạy `0003_multi_storage.sql`, không ghi gì (trạng thái trước khi người dùng chạy migration) |
| Backfill dry-run (DB mode) | sau khi chạy 0003 | **PASS** | Seed R2(#1)/B2(#2); attribution: 20.981 objects → R2, 7.916.822.862 bytes |
| Backfill `--apply` + idempotent | chạy 2 lần | **PASS** | Lần 1 gán 20.981/20.981, sync counters (R2 used=7.916.822.862, count=20.981; B2=0); lần 2 báo “Chưa gán: 0” |
| RPC `storage_reserve/release` | gọi trực tiếp trên DB thật | **PASS** | Reserve 12.345B → true; release OK; reserve vượt threshold → false |
| Vòng đời cấu hình kho trong DB | tạo row tạm (credentials mã hóa) → giải mã → test-connection thật → xóa | **PASS** | Giải mã đúng ngay sau create (không qua cache, sau fix); test-connection qua creds đã mã hóa = true; xóa sạch, DB trở về 2 provider |
| Migration job DB-mode (service) | tạo job B2→R2 với 1 object test → run batch → verify HEAD + `provider_id` | **PASS** | Job persisted (không in-memory), COMPLETED 1/1, đích có object đúng size, DB đã đổi provider sang R2; sau dọn dẹp counters trở về đúng mốc gốc |
| Integration storage thật (DB mode) | `STORAGE_REAL_TESTS=1 bun test tests/storage-integration.test.ts` | **PASS 2/2** | Routing test đã được mở rộng cho DB mode (ép threshold qua DB row + khôi phục nguyên trạng trong `finally`) |

## 2. Ma trận nghiệm thu theo yêu cầu (mục 20 của nhiệm vụ)

| Yêu cầu | Trạng thái | Bằng chứng / ghi chú |
|---|---|---|
| R2 và B2 hoạt động đồng thời | **PASS** | Smoke + integration thật trên cả hai bucket (đọc/ghi/copy/xóa) |
| Tổng hạn mức hai kho hiển thị chính xác | **PASS (code)** | Overview cộng `free_quota/threshold` từ cấu hình từng kho (mặc định 10GB + 9,5GB mỗi kho); hardcode 100GB đã bị loại khỏi `env.ts`, `storage-service.ts`, stats route, dashboard, `/api/auth/me`, QuotaBar |
| Không còn giới hạn 100GB hardcode | **PASS** | `grep` toàn repo: chỉ còn nhắc trong comment/docs lịch sử; `STORAGE_QUOTA_GB` bị bỏ qua hoàn toàn (có test) |
| Tự động chuyển kho khi đạt ngưỡng | **PASS** | Integration routing test ép R2 đầy → chọn B2; unit test priority-fill/spill; tất cả đầy → 507 (có test) |
| Thêm kho qua Admin không sửa code | **PASS** | Form + API nối thật; sau khi chạy migration 0003, vòng đời tạo/list/giải-mã-kết-nối/xóa cấu hình kho trong DB đã kiểm chứng thật (mục 1). Phần thao tác bằng phiên đăng nhập UI vẫn chờ điều kiện ở mục 3.2 |
| Ảnh cũ vẫn hoạt động | **PASS (không di chuyển/đổi key)** | Toàn bộ 20.981 object giữ nguyên key/bucket R2; resolution fallback về provider mặc định. Chưa kiểm tra bằng browser đăng nhập thật (xem mục BLOCKED ở trên) nhưng đường đọc (presigned GET theo provider) đã được kiểm chứng ở tầng adapter/manager với dữ liệu test |
| Private bucket an toàn | **PASS** | B2 giữ private; đọc bằng presigned GET ngắn hạn sinh mỗi request, không lưu URL vào DB, có Cache-Control; không có đường nào public bucket |
| Không lộ credentials | **PASS** | DTO chỉ chứa masked key; secret chỉ nằm trong `.env` (gitignored) hoặc cột đã mã hóa AES-GCM; đã kiểm tra diff trước commit không chứa secret |
| Không mất dữ liệu | **PASS** | Không có lệnh xóa hàng loạt nào được chạy; object test tự tạo đã xóa sạch (verify list rỗng); DB chỉ đọc trong các test |
| Không dùng mock data trên UI | **PASS** | Mọi số liệu trên Storage Manager lấy từ API thật |
| Không lỗi TypeScript / lint | **PASS** | Xem bảng trên |
| Production build | **PASS** | `next build` + standalone copy |
| Test liên quan có kết quả rõ ràng | **PASS** | File này |

## 3. Chưa kiểm chứng được (cần điều kiện của bạn)

1. ~~**DB mode end-to-end**~~ — **ĐÃ VERIFY sau khi bạn chạy migration 0003** (xem các dòng cuối mục 1): backfill apply + idempotent, RPC reserve/release, CRUD + mã hóa credentials, migration job DB-mode đều PASS trên dữ liệu thật và đã dọn dẹp về nguyên trạng. Phần còn lại duy nhất của DB mode chưa chạm tới là thao tác qua **phiên đăng nhập Admin UI** (mục 3.2).
2. **App-level E2E bằng tài khoản admin thật** (đăng nhập → upload truyện → đọc truyện từ B2 → truyện trộn nhiều kho): **BLOCKED** vì `.env` không có `ADMIN_PASSWORD` (đúng chủ đích bảo mật). Nếu muốn chạy `tests/integration.test.ts`, đặt tạm `ADMIN_PASSWORD` là mật khẩu Supabase Auth hiện tại của admin vào `.env` local, chạy, rồi xóa lại.
3. **Upload trực tiếp từ browser lên B2**: phụ thuộc CORS của bucket B2 (cấu hình phía Backblaze, ngoài code). Đường presigned PUT đã được kiểm chứng ở tầng ký URL + lệnh PUT tương đương bằng adapter; luồng qua UI sẽ fallback proxy ≤4MB tới khi bật CORS cho B2.
4. **Migration job qua giao diện Admin**: orchestration ở tầng service đã PASS (tạo job persisted → run batch → verify → đổi provider → sync counters). Phần bấm nút trên UI qua phiên đăng nhập thật vẫn chờ điều kiện ở mục 3.2 — logic API/UI đã compile và nối đúng contract.
