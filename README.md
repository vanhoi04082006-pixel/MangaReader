# MangaReader — Thư viện truyện tranh cá nhân

Nền tảng đọc truyện tranh & xem phim nhiều người dùng (admin quản trị nội dung, người dùng đăng ký xem) với lưu trữ media trên **Cloudflare R2 / Backblaze B2**, xác thực **Supabase Auth**, giao diện dark-mode chuyên nghiệp và trình đọc truyện hai chế độ (cuộn dọc / từng trang).

> Tên dự án: **MangaReader** (repo: `MangaReader`). Cookie session giữ tiền tố `tsundoku_*` như định danh kỹ thuật cũ để không mất phiên đã đăng nhập — xem `docs/MANGAREADER_RENAME_REPORT.md`.

![Stack](https://img.shields.io/badge/Next.js%2016-App%20Router-black) ![DB](https://img.shields.io/badge/Prisma-SQLite%20%2F%20Postgres-green) ![Storage](https://img.shields.io/badge/Cloudflare%20R2-Private%20Bucket-orange) ![Auth](https://img.shields.io/badge/Supabase-Auth-blue)

---

## Mục lục

1. [Tính năng](#1-tính-năng)
2. [Kiến trúc](#2-kiến-trúc)
3. [Cài đặt nhanh](#3-cài-đặt-nhanh)
4. [Cấu hình Supabase](#4-cấu-hình-supabase)
5. [Cấu hình Cloudflare R2](#5-cấu-hình-cloudflare-r2)
6. [Database](#6-database)
7. [Deploy lên Vercel](#7-deploy-lên-vercel)
8. [API Endpoints](#8-api-endpoints)
9. [Bảo mật](#9-bảo-mật)
10. [Kiểm thử](#10-kiểm-thử)
11. [Backup & Khôi phục](#11-backup--khôi-phục)
12. [Xử lý sự cố](#12-xử-lý-sự-cố)

---

## 1. Tính năng

### Giao diện responsive (mobile-first)
- **Thanh tab dưới cùng trên điện thoại** (Tổng quan / Thư viện / Yêu thích / Lịch sử / Thêm truyện) — thay cho drawer menu, tôn trọng safe-area (tai thỏ); desktop giữ sidebar.
- Grid thư viện co giãn theo màn hình (2 cột ≥320px → 7 cột 2XL), card luôn hiện số chương/trang trên thiết bị cảm ứng (không phụ thuộc hover).
- Header hiển thị logo trên mobile, nút hành động co gọn (chỉ icon) ở màn hẹp, reader toolbar gọn + ẩn nút toàn màn hình trên mobile, tôn trọng `prefers-reduced-motion`.

### Xác thực & phân quyền (nhiều người dùng)
- Đăng nhập bằng email/mật khẩu qua **Supabase Auth**. Chế độ `AUTH_PROVIDER=local` (JWT tự cấp) **chỉ dùng cho dev** — production tự chối (fail-closed).
- **Đăng ký mở** cho mọi người (`/api/auth/register`, dùng ngay không cần xác nhận email); admin gốc bootstrap qua `bun run scripts/bootstrap-admin.ts`.
- **Vai trò** (`profiles.role`): `admin` quản trị nội dung/hệ thống, `user` chỉ xem & tương tác. Admin gốc vẫn được pin bằng `ADMIN_EMAIL` + `ADMIN_USER_ID` (bắt buộc trong production) để không mất quyền.
- **Ranh giới phân quyền trung tâm `requireAdmin()`**: mọi API quản trị kiểm tra server-side session hợp lệ + vai trò admin (pin env hoặc role trong DB). Non-admin nhận 403.
- Session bằng httpOnly cookie (Secure + SameSite=Lax ở production) + tự động refresh; logout revoke session ở Supabase và xóa cache xác minh ngay.
- **CSRF**: mọi mutation dùng cookie bị kiểm tra Origin/Referer/Sec-Fetch-Site (cross-site → 403).
- **Rate limit** (DB-backed, tương thích Vercel serverless): login 10/15 phút/IP, refresh, presign, upload, cleanup...

### Thư viện
- Grid/List view, ảnh bìa tỉ lệ 2:3, hover effects + stagger animation.
- Tìm kiếm theo tên/tên khác/tác giả (debounce, case-insensitive cả SQLite & PostgreSQL), lọc theo thể loại + trạng thái.
- Sắp xếp: tên, ngày thêm, ngày cập nhật, lần đọc gần nhất. Phân trang.

### Upload (kiến trúc serverless-friendly)
- **Nhập hàng loạt từ thư mục** (`#/upload`, tab mặc định): chọn 1 bộ truyện hoặc thư mục cha chứa nhiều bộ — tự nhận diện cấu trúc, xem trước rồi nhập toàn bộ. Xem chi tiết [mục riêng](#nhập-hàng-loạt-từ-thư-mục) bên dưới.
- **ZIP**: parser central-directory tự viết — đọc index trước (không giải nén cả archive vào RAM), lọc file rác (`__MACOSX`, file hệ thống), giới hạn 3000 ảnh/chương + chặn decompression bomb (entry giải nén > 100MB bị bỏ qua), natural sort (**`2.jpg` < `10.jpg`**), giải nén + upload từng trang.
- **Thư mục** (`webkitdirectory`) và chọn từng ảnh (tab "Upload từng chương").
- Presigned PUT trực tiếp browser → R2 (**ký kèm Content-Length**); fallback qua proxy server **chỉ cho file ≤ 4MB** (giới hạn body của Vercel) — file lớn bắt buộc presigned PUT (cần CORS cho bucket). UI hiển thị **chế độ đang dùng (trực tiếp/qua máy chủ)** và cảnh báo rõ khi phải dùng proxy (chưa cấu hình CORS).
- **Batch presign** (`/api/uploads/presign-batch`, tối đa 100 file/request): import 7.297 ảnh chỉ cần ~73 request thay vì 7.297 — không còn chạm rate limit presign (1000 request/10 phút). Presign lazy theo cửa sổ 100 file để URL 15 phút không hết hạn giữa chừng; gặp 429 tự chờ (theo `Retry-After`) rồi thử lại.
- Proxy đếm **byte thực tế** khi streaming, yêu cầu key đang `PENDING`, đúng namespace + MIME, kích thước thực phải khớp khai báo.
- **Finalize có xác minh**: trước khi ghi nhận trang, server HeadObject từng object trên R2 — kiểm tra tồn tại, đúng kích thước, đúng MIME, đúng manga/chapter (upsert/confirm theo batch 200 row).
- Concurrency 3, retry (không presign lại — tái dùng key), pause/resume, hủy + dọn file, tiến độ từng file + tổng (**%, tốc độ, ETA** — cả tab nhập hàng loạt), capture kích thước ảnh.
- **Quota theo từng kho kiểm tra server-side** khi presign (tính cả upload PENDING/reserved đang sống): kho đạt ngưỡng dừng (mặc định 9,5GB/10GB) thì tự chuyển sang kho kế tiếp; tất cả đầy → 507.
- Track mọi object đã cấp presign (bảng `storage_objects`) → phát hiện + dọn file mồ côi.

### Nhập hàng loạt từ thư mục

Tại **#/upload** → tab **"Nhập nhiều truyện từ thư mục"**: chọn (hoặc kéo-thả) thư mục — có thể chọn ngay một bộ truyện hoặc thư mục **cha** chứa nhiều bộ. Ứng dụng tự nhận diện từng bộ, hiển thị danh sách xem trước (bìa, metadata, số chương/trang, cảnh báo) rồi nhập tuần tự: tạo truyện → upload bìa → tạo chương → upload + finalize từng chương.

Cấu trúc mỗi bộ truyện (quy ước hentaivn):

```
Roubaitei (Hololive)/     ← tên thư mục = tên truyện
├── info.txt              ← metadata ("Key: value" mỗi dòng)
├── cover.jpg             ← ảnh bìa (jpg/png/webp/avif/gif đều được)
├── Chương 1/             ← mỗi thư mục con = 1 chương (tên = tên chương)
│   ├── 1.jpg
│   ├── 2.jpg ...         ← ảnh đánh số → xếp theo thứ tự tự nhiên (2 < 10)
└── Chương 2/ ...
```

Ánh xạ trường `info.txt` (thiếu trường nào thì bỏ trống; trường web không hỗ trợ thì **bỏ qua**, không báo lỗi):

| info.txt | Trường trên web |
|---|---|
| `Tên` | Tên truyện (thiếu → dùng tên thư mục) |
| `Tên Khác` | Tên khác |
| `Thể Loại` | Thể loại (tách dấu phẩy, tự tạo genre mới) |
| `Tác giả` | Tác giả |
| `Tình Trạng` | Trạng thái ("Đã hoàn thành" → Hoàn thành, "Đang tiến hành" → Đang tiến hành, "Tạm ngưng" → Tạm dừng, "Drop" → Drop; mặc định Đang tiến hành) |
| `Nhóm dịch`, `Lượt xem`, `Update`, `Nguồn` | *Bỏ qua* (web không sử dụng) |

Chi tiết xử lý:
- Số chương được suy ra từ tên thư mục ("Chương 12" → 12, "5.5" → 5.5, "Extra" → "Extra").
- Tùy chọn **"Bỏ qua truyện đã có trong thư viện"** (bật mặc định) — trùng tên thì bỏ qua, tránh nhập đôi khi chạy lại.
- Lỗi một truyện **không chặn** các truyện sau; nút "Nhập lại truyện lỗi" chỉ chạy lại phần chưa xong (chương đã xong không bị tạo lại — chương trùng số được tái dùng nếu rỗng).
- Giới hạn presign (1000 ảnh / 10 phút) được xử lý tự động: gặp 429 sẽ chờ rồi thử lại.
- Hủy giữa chừng an toàn: các object đã presign nhưng chưa finalize được dọn khỏi R2.

### Đọc truyện
- **Cuộn dọc** (virtualized — chỉ render trang trong viewport, khôi phục vị trí cuộn).
- **Từng trang**: phím mũi tên/Space (không xung đột khi đang focus ô nhập/slider/nút), click zone trái/phải, **tap vùng giữa để thu gọn/mở thanh công cụ**, **vuốt ngang để đổi trang (mobile, tôn trọng hướng đọc LTR/RTL)**, hướng đọc LTR/RTL.
- Ô nhập số trang (Enter để chuyển, Escape hoàn tác), thanh trượt nhảy nhanh, popover chọn chương **có phân trang** (truyện > 200 chương vẫn chuyển được).
- Toolbar chỉ thu gọn/mở bằng tay (nút sách + FAB nổi) — không tự ẩn khi chạm/cuộn.
- Cài đặt lưu localStorage: chế độ, fit (width/height/original), khoảng cách trang, nền đọc (tối/đen/sáng), số trang preload.
- Tự lưu tiến độ (throttle + khi rời trang/ẩn tab), "Tiếp tục đọc", lịch sử đọc.

### Lưu trữ đa kho (Multi-Storage: R2 + Backblaze B2 + S3-compatible)

- **Nhiều kho đồng thời** — Cloudflare R2 (mặc định, priority 1) và Backblaze B2 private bucket (priority 2), thêm kho S3-compatible bất kỳ qua Admin mà không sửa code. Mỗi kho có free quota/quota/threshold riêng (mặc định 10GB/10GB/9,5GB) — **không còn hạn mức 100GB hardcode** như trước.
- **Tự động phân phối (Priority Fill mặc định)**: upload mới đổ vào kho ưu tiên còn trống theo ngưỡng; đầy thì chuyển kho kế tiếp; tất cả đầy → từ chối 507 rõ ràng. Hỗ trợ cả Round Robin / Least Used / Maximum Available / Manual. Reserve dung lượng nguyên tử (RPC ở DB mode) chống race khi upload đồng thời.
- **Trang Quản lý lưu trữ** đầy đủ: tổng quan các kho (đã dùng/free/objects/cảnh báo 70%·85%·đầy), thẻ từng kho, Thêm/Sửa kho (test kết nối trước khi lưu, credentials mã hóa AES-256-GCM), bật/tắt, chỉ-đọc, đổi priority/ngưỡng, Đồng bộ dung lượng, Quét bucket đối chiếu, Duyệt objects, Nhật ký thao tác, và **Di chuyển dữ liệu giữa các kho** (dry-run → copy → verify → cập nhật DB → xóa nguồn tùy chọn, pause/resume/cancel).
- **Tương thích ngược tuyệt đối**: ảnh cũ trên R2 giữ nguyên key/bucket, đọc bình thường; trước khi chạy migration `0003` app tự chạy ở chế độ env fallback (provider từ `R2_*`/`B2_*`). Chi tiết: `docs/STORAGE_ARCHITECTURE.md`, `docs/STORAGE_CONFIGURATION.md`, `docs/STORAGE_MIGRATION.md`.

### Lưu trữ (toàn vẹn DB ↔ R2)
- Thống kê dung lượng thật từ DB metadata — **SUM toàn bộ bằng phân trang** (không bị PostgREST cắt 1000 row), kèm breakdown: đã xác nhận / chờ finalize / chờ xóa / mồ côi.
- **Audit file mồ côi (đã fix false positive)**: quét ListObjectsV2 phân trang, mỗi trang 1000 object được đối chiếu DB bằng **lookup chunk theo ngân sách URL (~55 key/request)** — request `.in()` 1000 key sẽ vượt giới hạn ~8KB của PostgREST → bị từ chối → cũ từng coi toàn bộ là mồ côi (bug "10.755 file / 3.8GB có thể thu hồi"). Lỗi DB giờ được **nâng lên** thay vì nuốt lặng rồi đếm sai.
- **Cleanup 3 chế độ** (`mode: pending | failed | keys`), UI có nút riêng cho từng chế độ, **dry-run mặc định** (xem trước số ứng viên rồi mới xác nhận): dọn upload gián đoạn (PENDING > 24h), retry xóa thất bại (DELETE_PENDING), dọn mồ côi (chỉ theo danh sách audit; server tái kiểm tra tham chiếu + bỏ qua PENDING còn tươi trước khi xóa).
- **Xóa an toàn (idempotent)**: xóa truyện/chương/trang đánh dấu `DELETE_PENDING` → xóa DB → xóa R2 → **chỉ** xóa metadata khi R2 xác nhận đã xóa. Xóa thất bại → giữ metadata, retry qua cleanup (`mode: "failed"`). Không bao giờ mất tham chiếu tới object thật.
- Abort upload chỉ nhắm vào object `PENDING` (không thể abort object đã CONFIRMED).

### Khác
- Dashboard tổng quan (số liệu thật), yêu thích, lịch sử, cài đặt.
- Health check công khai tối giản (`/api/health`) + readiness chi tiết **chỉ admin** (`/api/health/ready`).
- Dark mode mặc định + light mode, responsive mobile (sidebar → drawer), Framer Motion, tiếng Việt đầy đủ.

---

## 2. Kiến trúc

```
Browser ──login──▶ Next.js API (requireAdmin) ──▶ Supabase Auth (REST)
   │                                        └───▶ Prisma ──▶ SQLite (dev) / Supabase Postgres (prod)
   ├── presigned PUT ──────────────▶ Cloudflare R2 (private bucket)   ← đường chính (file bất kỳ ≤ 100MB)
   └── proxy qua /api/uploads/direct ──▶ R2                            ← fallback (≤ 4MB, Vercel limit)
```

- **Next.js 16 App Router** + React 19 + TypeScript + Tailwind 4 + shadcn/ui.
- **Prisma 6**: SQLite cho dev; PostgreSQL (Supabase) cho production — schema PostgreSQL map đúng bảng `snake_case` (`@@map`/`@map`, `@db.Uuid`, `@db.BigInt`, `@db.Timestamptz`).
- **Zustand** (client state) + **TanStack Query** (server state) + **Framer Motion**.
- Cấu trúc thư mục: `src/app/api/*` (routes), `src/services/*` (business logic), `src/lib/*` (auth/env/r2/rate-limit), `src/features/*` (views), `src/components/*` (UI).

---

## 3. Cài đặt nhanh

Yêu cầu: **Bun** (hoặc Node 20+), Windows/Linux/macOS đều chạy được.

```bash
bun install
cp .env.example .env          # điền giá trị thật (xem mục 4, 5)
bun run db:push               # tạo SQLite dev (KHÔNG dùng --accept-data-loss)
bun run dev                   # http://localhost:3000  (Windows: bun run dev:win)
```

Đăng nhập bằng `ADMIN_EMAIL` + mật khẩu (quản lý bởi Supabase Auth). `ADMIN_PASSWORD` trong `.env` **chỉ dùng bootstrap** (tạo tài khoản lần đầu) — xem mục 4.

### Các lệnh

| Lệnh | Mô tả |
|---|---|
| `bun run dev` | Dev server (ghi `dev.log`; Windows dùng `dev:win`) |
| `bun run build` | Production build + copy standalone (cross-platform) |
| `bun run start` | Chạy standalone server (cross-platform) |
| `bun run lint` / `bun run typecheck` | ESLint / TypeScript |
| `bun test` | Toàn bộ test (unit + integration — cần dev server đang chạy) |
| `bun run db:push` | Áp schema SQLite cho dev (không mất dữ liệu) |
| `bun run db:generate` / `db:generate:pg` | Sinh Prisma client (SQLite / PostgreSQL) |
| `bun run scripts/bootstrap-admin.ts` | Bootstrap tài khoản admin (in UUID cho `ADMIN_USER_ID`) |
| `bun run verify:rls` (`scripts/verify-rls.ts`) | Kiểm tra **hợp đồng API key Supabase + RLS** qua PostgREST. Phase A (không cần bảng): key mới `sb_*` không-Bearer được chấp nhận, key sai 401, user JWT rác bị từ chối. Phase C (sau migration): anon + non-admin bị từ chối, service key đọc/ghi được — tạo user Supabase tạm + dòng test riêng, **luôn xóa sạch sau** (cleanup không bị `process.exit` bỏ qua; exit 0 PASS / 1 FAIL / 2 BLOCKED) |
| `bun run db:migrate:sqlite-to-postgres` | Chuyển dữ liệu SQLite dev → PostgreSQL (dry-run mặc định; `--apply` để ghi). Đường dẫn SQLite resolve theo thư mục schema Prisma — đúng trên Windows/Linux/macOS và mọi CWD; không tự tạo file mới |
| `bun run scripts/setup-r2.ts` | Kiểm tra bucket + CORS + roundtrip presign |

---

### Dev offline không cần Supabase/R2 (mini-service sandbox)

Muốn chạy UI local mà chưa có Supabase/R2 thật, repo có sẵn 2 mini-service thay thế:

```bash
# 1) PostgREST-compatible shim (SQLite) — mô phỏng subset Supabase REST app đang dùng
cd mini-services/pgrst-shim && bun install && bun run dev   # :54321

# 2) S3 storage local (s3rver — SigV4 presign như R2)
cd mini-services/s3-storage && bun install && bun run dev   # :9000

# 3) .env local: AUTH_PROVIDER=local, NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321,
#    R2_ENDPOINT=http://localhost:9000, R2 keys S3RVER/S3RVER, AUTH_SECRET (hex 64)

# 4) Sinh dữ liệu demo (12 truyện — bìa + chương + trang) CHO SHIM LOCAL
bun run scripts/seed-local-demo.ts        # --force để seed lại từ đầu
```

Script seed **chỉ ghi vào DB/bucket của shim local** (từ chối chạy nếu thiếu `mini-services/pgrst-shim/data/pgrst.db` hoặc s3rver không phản hồi) — không bao giờ đụng môi trường thật. Production vẫn dùng Supabase + R2 như cấu hình chuẩn.

---

## 4. Cấu hình Supabase

1. Tạo project tại [supabase.com](https://supabase.com) → lấy URL + keys ở **Project Settings > API**:
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (publishable)
   - `SUPABASE_SERVICE_SECRET_KEY` (secret — **chỉ server**, không đặt `NEXT_PUBLIC_`)
2. **Đăng ký**: API đăng ký của app tự tạo user qua Admin API nên không phụ thuộc toggle "Allow new users to sign up" / "Confirm email" của Supabase (app tự kiểm soát chính sách và rate-limit).
3. **Bootstrap admin** (chỉ làm 1 lần khi triển khai lần đầu):
   ```bash
   bun run scripts/bootstrap-admin.ts
   ```
   Script tạo tài khoản admin (email_confirm = true) và in **UUID**. Đặt UUID đó vào `ADMIN_USER_ID` trong `.env` (và biến môi trường Vercel).

   **Vòng đời `ADMIN_PASSWORD` (bootstrap-only)**: biến này chỉ cần lúc tạo tài khoản lần đầu. Sau khi tài khoản đã tồn tại trong Supabase Auth: (1) đổi mật khẩu tại Authentication > Users, (2) **xóa `ADMIN_PASSWORD`** khỏi env production. Login/refresh/logout/readiness hoạt động bình thường không cần nó — mật khẩu do Supabase Auth quản lý. Ứng dụng không bao giờ tạo lại/reset tài khoản admin đã tồn tại.
4. **Chạy migration SQL** (production): mở **SQL Editor**, dán toàn bộ `supabase/migrations/0001_init.sql`, Run. Migration tạo 12 bảng (10 bảng dữ liệu + `app_config` + `rate_limit_hits`), bật RLS **admin-only** và seed `app_config.admin_user_id`.
5. Xác minh RLS: `bun run verify:rls` (Phase A kiểm tra key chạy được ngay cả trước migration; phần RLS cần bảng — anon + non-admin bị từ chối, script tạo user Supabase tạm + dòng test riêng, xóa sạch sau).
8. **Chạy migration Multi-Storage (0003)** để dùng quản lý kho trong DB: SQL Editor → dán `supabase/migrations/0003_multi_storage.sql` → Run, đặt `STORAGE_ENCRYPTION_KEY` trong `.env`, rồi `bun run scripts/backfill-storage-providers.ts` (dry-run) và `--apply`. Trước khi chạy bước này app vẫn hoạt động ở env fallback với `R2_*`/`B2_*` — xem `docs/STORAGE_CONFIGURATION.md`.
6. **Chuyển dữ liệu SQLite dev sang PostgreSQL** (nếu cần giữ dữ liệu cũ): `bun run db:migrate:sqlite-to-postgres` (dry-run trước, `--apply` khi chắc chắn — xem chi tiết trong script).
7. `ADMIN_USER_ID` **bắt buộc trong production**: readiness (`/api/health/ready`) báo degraded nếu thiếu, sai định dạng UUID, hoặc không khớp `app_config.admin_user_id`.

---

## 5. Cấu hình Cloudflare R2

1. Tạo **private bucket** (không bật public access) → lấy Account ID, Access Key, Secret (quyền Object Read & Write là đủ) → điền `R2_*` vào `.env`.
2. Chạy `bun run scripts/setup-r2.ts` — kiểm tra bucket, thử roundtrip presigned PUT/GET.
3. **CORS cho upload trực tiếp** (quan trọng): bucket > Settings > CORS Policy:
   ```json
   [{
     "AllowedOrigins": ["https://<domain-cua-ban>", "http://localhost:3000"],
     "AllowedMethods": ["GET", "PUT", "HEAD"],
     "AllowedHeaders": ["*"],
     "ExposeHeaders": ["ETag"],
     "MaxAgeSeconds": 3600
   }]
   ```
   **Lưu ý quan trọng (đã xác minh bằng thực tế):** token API R2 chỉ có quyền **object-level** sẽ bị `AccessDenied` khi `GetBucketCors`/`PutBucketCors` — tức là **không thể sửa CORS qua API/script**. Phải dán JSON trên bằng tay trong **Cloudflare Dashboard → R2 → bucket `manga-storage` → Settings → CORS Policy**. Gồm cả origin production (`https://mangareader-chi.vercel.app` hoặc domain tùy chỉnh) VÀ `http://localhost:3000` cho dev.

   **Chưa có CORS thì app vẫn chạy** — upload tự fallback qua proxy server nhưng bị giới hạn **4MB/ảnh** (giới hạn body của Vercel), chậm và tốn băng thông server. Từ bản này UI **không im lặng fallback nữa**: tiến độ upload hiển thị rõ chế độ đang dùng và treo cảnh báo vàng kèm hướng dẫn cấu hình khi phải đi qua proxy. Cấu hình CORS để upload trực tiếp file tới 100MB.

---

## 6. Database

**Dev (mặc định)**: SQLite tại `DATABASE_URL=file:../db/custom.db` (tương đối — chạy được mọi OS). `bun run db:push` để áp schema (additive).

**Production (Supabase PostgreSQL)**: nguồn chân lý là **SQL migrations** trong `supabase/migrations/` — chạy qua SQL Editor, KHÔNG dùng `prisma db push` hay `prisma migrate` cho production. Schema `prisma/schema.postgres.prisma` map 1-1 với SQL (`@@map("mangas")`, `@map("created_at")`, `@db.Uuid`, `@db.BigInt`, `@db.Timestamptz(6)`) và chỉ dùng để **sinh Prisma client** cho production build (`bun run db:generate:pg`).

### Bảng dữ liệu (12)

| Bảng | Vai trò |
|---|---|
| `profiles` | Map user Supabase Auth |
| `mangas`, `chapters`, `pages` | Dữ liệu truyện (UUID, snake_case) |
| `genres`, `manga_genres` | Thể loại + liên kết |
| `favorites`, `reading_progress`, `reading_history` | Yêu thích / tiến độ / lịch sử |
| `storage_objects` | Metadata file R2: `PENDING → CONFIRMED → DELETE_PENDING` |
| `app_config` | Định danh admin (`admin_user_id`) cho RLS |
| `rate_limit_hits` | Rate limit fixed-window (DB-backed) |

### RLS — hiểu đúng ranh giới

- RLS **admin-only** (policy so khớp `auth.uid()` với `app_config.admin_user_id`) bảo vệ bề mặt **PostgREST** (anon key): anon và user Supabase không-admin đều bị từ chối (xác minh bằng `scripts/verify-rls.ts`).
- Ứng dụng truy cập qua **Prisma với role `postgres`** (table owner — không bị RLS ràng buộc). Ranh giới phân quyền thật của ứng dụng là **`requireAdmin()` ở tầng API**, không phải RLS.

---

## 7. Deploy lên Vercel

1. Fork/import repo `MangaReader`, framework tự nhận Next.js.
2. **Environment Variables** (Production) — đặt **đúng danh sách dưới đây**, KHÔNG copy trọn bộ `.env.example`:
   - `DATABASE_URL` = connection string **Session pooler** của Supabase (`...pooler.supabase.com:5432/postgres?pgbouncer=true&connection_limit=1`)
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_SECRET_KEY` (Supabase Dashboard > Project Settings > API)
   - `AUTH_PROVIDER=supabase`, `ADMIN_EMAIL`, `ADMIN_USER_ID=<uuid>` — yêu cầu đã chạy migration SQL + bootstrap admin **trước đó** (mục 4)
   - `AUTH_SECRET` (chuỗi 64 hex riêng cho production — không dùng lại của dev)
   - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT`
   - `NEXT_PUBLIC_APP_URL=https://<domain>`; tùy chọn: `R2_ALLOWED_ORIGINS=https://<domain>`, `R2_MAX_STORAGE_GB`, `B2_BUCKET_NAME/B2_ACCESS_KEY_ID/B2_SECRET_ACCESS_KEY/B2_ENDPOINT/B2_REGION/B2_MAX_STORAGE_GB` (kho B2 thứ hai), `STORAGE_STRATEGY`, `STORAGE_ENCRYPTION_KEY` (bắt buộc khi thêm kho qua Admin UI), `SIGNED_URL_EXPIRY_SECONDS`. ⚠️ `STORAGE_QUOTA_GB` cũ không còn được dùng.
   - **KHÔNG đặt `ADMIN_PASSWORD` vào Vercel Production env** — biến này **bootstrap-only**: chỉ cần trong `.env` local khi chạy `scripts/bootstrap-admin.ts` lần đầu. Sau khi tài khoản đã tồn tại, đổi mật khẩu tại Supabase Dashboard > Authentication rồi xóa hẳn biến khỏi mọi env. Login/refresh/logout/readiness không đọc `ADMIN_PASSWORD` khi tài khoản đã tồn tại (mật khẩu do Supabase Auth quản lý).
3. **Build Command**: `bun run db:generate:pg && bun run build` (sinh Prisma client PostgreSQL rồi build).
4. **CI gate trước khi promote**: chỉ merge vào `main` khi GitHub Actions CI xanh (lint, typecheck, unit tests, `bun audit`, production build — xem `.github/workflows/ci.yml`). Vercel deploy Production từ `main`, nên mọi commit vào `main` phải đi qua PR có CI xanh (branch protection yêu cầu các check này). Nếu deploy thủ công qua Vercel CLI: chạy `bun audit --audit-level=high` tại local trước khi promote.
5. Giới hạn cần nhớ trên Vercel:
   - Body request tới serverless ~4.5MB → **proxy upload chỉ nhận ≤ 4MB**; file lớn đi presigned PUT trực tiếp (cần CORS bucket — mục 5).
   - Giải nén ZIP diễn ra **phía client** — không vướng giới hạn request size.
6. Sau deploy: `/api/health` (công khai) trả `ok`; đăng nhập rồi mở Settings xem Trạng thái hệ thống (DB + R2) hoặc gọi `/api/health/ready`. Danh sách kiểm tra đầy đủ trước/sau deploy: `docs/MANGAREADER_LOCAL_VALIDATION_RUNBOOK.md`.

---

## 8. API Endpoints

Tất cả API (trừ `/api/health`, `/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout`) yêu cầu **admin session** (401 chưa đăng nhập / 403 không phải admin). Mutation có cookie bị kiểm CSRF.

| Method | Endpoint | Mô tả |
|---|---|---|
| GET | `/api/health` | Health công khai (tối giản) |
| GET | `/api/health/ready` | Readiness chi tiết (admin) |
| POST | `/api/auth/login` / `logout` / `refresh` | Đăng nhập / đăng xuất (revoke) / làm mới |
| GET | `/api/auth/me` | Thông tin user hiện tại + `isAdmin` |
| GET/POST | `/api/mangas` | Danh sách (tìm/loc/sắp xếp) / tạo |
| GET/PATCH/DELETE | `/api/mangas/:id` | Chi tiết / cập nhật / xóa (đồng bộ R2) |
| GET/POST | `/api/mangas/:id/chapters` | Danh sách chương / tạo |
| GET/PATCH/DELETE | `/api/chapters/:id` | Chi tiết chương / cập nhật / xóa |
| GET/POST/DELETE | `/api/chapters/:id/pages` | Trang / finalize (có HeadObject verify) / xóa hết |
| DELETE | `/api/chapters/:id/pages/:pageId` | Xóa 1 trang |
| GET | `/api/chapters/:id/reader` | Payload reader (presigned URLs + tiến độ) |
| POST | `/api/uploads/presign` | Cấp presigned PUT (quota check, ký size) |
| POST | `/api/uploads/direct` | Proxy upload (≤ 4MB, đếm byte, PENDING only) |
| POST | `/api/uploads/abort` | Hủy upload (chỉ PENDING, safe-delete) |
| POST | `/api/mangas/:id/cover` / `cover/from-page` | Finalize bìa (verify R2) / sao chép từ trang |
| POST | `/api/mangas/:id/favorite` | Bật/tắt yêu thích |
| GET | `/api/dashboard`, `/api/genres`, `/api/history`, `/api/progress` (PUT) | Dashboard / thể loại / lịch sử / tiến độ |
| GET | `/api/storage/stats`, `/api/storage/audit` | Thống kê / audit mồ côi |
| POST | `/api/storage/cleanup` | Dọn dẹp: `pending` / `keys` / `failed` (retry DELETE_PENDING) |

---

## 9. Bảo mật

- **Phân quyền**: `requireAdmin()` / `requireAdminMutation()` cho mọi route bảo vệ — email + UUID admin kiểm tra server-side mỗi request. Cookie chỉ là phương tiện vận chuyển token.
- **Cookie**: `httpOnly`, `SameSite=Lax`, `Secure` ở production, refresh token cô lập path `/api/auth`.
- **Fail-closed**: `AUTH_PROVIDER=local` bị từ chối ở production; cấu hình sai → từ chối xác thực (không tự hạ cấp).
- **CSRF**: Origin/Referer + Sec-Fetch-Site cho mọi mutation có cookie; presigned PUT tới R2 không đi qua API nên không bị ảnh hưởng.
- **Upload**: object key sinh server-side theo namespace; presign ký Content-Length; proxy đếm byte thật; finalize HeadObject verify (size + MIME + ownership). Client không thể ghi đè object tùy ý.
- **Secrets**: service key/R2 secret chỉ đọc ở server (`src/lib/env.ts` — không import vào client component); `.env` trong `.gitignore`.
- **Rate limit**: DB-backed (SQLite/Postgres) — hoạt động trên Vercel serverless.
- **RLS**: admin-only cho bề mặt PostgREST (xem mục 6).

Chi tiết đầy đủ mọi kiểm soát + bằng chứng kiểm thử: `docs/MANGAREADER_PRODUCTION_READINESS_REPORT.md`.

---

## 10. Kiểm thử

```bash
bun run dev                    # integration test cần server đang chạy
bun test tests/unit.test.ts    # 100 unit tests
bun test tests/integration.test.ts  # 57 integration tests (cần server + Supabase/R2 thật)
```

- **CI (GitHub Actions)**: mỗi PR/push vào `main` tự chạy lint, typecheck, unit tests, `bun audit` và production build (`.github/workflows/ci.yml`). Integration chỉ chạy trong CI khi bật biến repo `ENABLE_INTEGRATION_TESTS=true` + cấu hình secrets staging (mặc định bỏ qua).

- **Unit**: provider fail-closed, ranh giới admin identity, CSRF, JWT expiry, ZIP hardening (bomb/caps), **hợp đồng header key Supabase (sb_* mới + legacy JWT)**, resolve đường dẫn SQLite (Windows/UNC/query param), JWT payload/session_id, luồng verify-rls (cleanup luôn chạy — fetch mock), **chunking ngân sách URL + phân lớp orphan audit (mock 10.755 key → 0 false positive) + SUM dung lượng theo status**.
- **Integration** (chạy với Supabase + R2 thật): login đúng/sai/non-admin, user Supabase thứ 2 bị 403 ở mọi API bảo vệ, CSRF cross-site, upload roundtrip thật (presign → R2 → finalize verify → xóa đồng bộ), giới hạn proxy, abort an toàn, logout revoke, **revocation cross-runtime (replay token ở tiến trình riêng sau logout bị từ chối; token revoked không DELETE/cleanup/mutation được)**, rate limit 429.
- Test không chạm dữ liệu thật: tạo/xóa dữ liệu riêng; user Supabase tạm được xóa sau test; bảng rate limit được reset trước mỗi lần chạy.
- Ghi chú: `bun test tests/` chạy cả 2 file trong 1 process — file unit đã snapshot/hoàn nguyên env để không rò rỉ cấu hình sang file integration.

---

## 11. Backup & Khôi phục

- **Database (Supabase)**: Dashboard > Database > Backups (daily tự động theo plan) + export SQL thủ công định kỳ (SQL Editor > Download). **Backup database KHÔNG bao gồm ảnh trên R2.**
- **R2**: bật **Object Versioning** hoặc dùng R2 Inventory/export nếu cần khả năng phục hồi ảnh; sao lưu bucket bằng công cụ đồng bộ (vd `rclone`) nếu muốn.
- **Khôi phục**: restore DB → chạy `bun run scripts/setup-r2.ts` (kiểm tra bucket) → Storage UI > Audit để đối chiếu metadata ↔ object (cleanup xóa mồ côi/`failed` retry nếu lệch).
- Quy mô multi-storage: ngưỡng dừng mặc định 9,5GB/kho (free tier 10GB) là giới hạn mềm phía ứng dụng — dung lượng bị tính phí thật có thể gồm cả versions cũ/multipart dang dở ngoài tầm app quản lý; dùng "Quét bucket" trong Quản lý lưu trữ để đối chiếu. Cẩn thận hạn mức operations/egress của từng nhà cung cấp.

---

## 12. Xử lý sự cố

| Triệu chứng | Nguyên nhân / cách xử lý |
|---|---|
| Login báo "Thao tác quá nhanh" | Rate limit 10 lần/15 phút/IP (bảng `rate_limit_hits`) — chờ hoặc xóa row window hiện tại khi dev. |
| Upload file lớn lỗi "vượt quá giới hạn proxy 4MB" | Bucket chưa có CORS → cấu hình CORS (mục 5) để dùng presigned PUT trực tiếp. |
| Finalize báo "Không xác minh được object trên R2" | Object chưa PUT xong / kích thước khai báo sai — upload lại đúng file; kiểm tra `storage_objects.status`. |
| 403 "Tài khoản không có quyền" với session hợp lệ | Email/UUID không khớp `ADMIN_EMAIL`/`ADMIN_USER_ID` — chạy `scripts/bootstrap-admin.ts` để lấy đúng UUID. |
| 403 "Yêu cầu cross-site bị từ chối" | Mutation thiếu/khác Origin — client phải gọi same-origin (trình duyệt hiện đại luôn tự gửi Origin). |
| Storage có object "DELETE_PENDING" | Xóa R2 thất bại trước đó — Storage > Dọn dẹp > retry (`mode: failed`), hoặc chạy lại tới khi sạch. |
| `prisma db push` đòi xóa dữ liệu | Schema drift — KHÔNG chạy với `--accept-data-loss` trên dữ liệu thật; kiểm tra diff trước. |
| Migration SQL lỗi "column does not exist" | Đảm bảo chạy đúng thứ tự `supabase/migrations/*.sql` (hiện chỉ cần `0001_init.sql`). |

---

## Giấy phép & phạm vi

Dự án cá nhân mở rộng thành nền tảng nhiều người dùng (admin + user), không phân phối công khai. Tên chuẩn: **MangaReader**.
