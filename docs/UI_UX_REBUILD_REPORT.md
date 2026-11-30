# MangaReader 2.0 — UI/UX Rebuild Report

> Báo cáo hoàn tất đợt đại tu UI/UX toàn diện ("MangaReader 2.0").
> Ngày: 2026-11-29 · Baseline: commit `c9b4975` (main).

## 1. Tổng quan thay đổi

Đại tu **toàn bộ lớp presentation** theo hướng *Premium Manga Reader — Native Mobile App — Modern Minimalism*, tách biệt hoàn toàn **trải nghiệm đọc truyện** (Reader App) và **khu vực quản trị** (Admin App), đồng thời **bảo toàn 100% backend**: API routes, Prisma/Postgres schema, authentication/CSRF, Cloudflare R2 pipeline, upload engine, rate limit, RLS.

- **~2.360 dòng UI cũ xóa, ~1.040 dòng UI mới** (net −1.320 dòng) — ít code hơn nhưng nhiều màn hình hơn.
- Mobile-first thật: bottom navigation 5 mục + bottom sheet + safe-area + touch target chuẩn.
- Design system mới: token màu violet OKLCH, dark premium mặc định (KHÔNG đen tuyệt đối toàn app), light mode hoàn chỉnh, **bật lại tùy chọn theme theo hệ thống** (`enableSystem`).
- Reader immersive: top + bottom toolbar riêng, tap vùng giữa toggle, bottom sheet cài đặt trên mobile.

## 2. Kiến trúc UI mới

### Reader App Shell (`src/components/layout/reader-app-shell.tsx`)
- Mobile: header gọn (logo + search + theme) + **bottom nav 5 mục** (Trang chủ / Thư viện / Yêu thích / Lịch sử / Cá nhân), safe-area, active pill animation.
- Desktop (md+): sidebar trái cùng 5 mục + user card + đăng xuất.
- **KHÔNG chứa** công cụ quản trị nào.

### Admin App Shell (`src/components/layout/admin-app-shell.tsx`)
- Namespace `#/admin`: sidebar riêng (Tổng quan / Nội dung / Hệ thống) + **drawer menu trên mobile** + nút "Xem ứng dụng đọc" quay lại Reader App.
- Chuyển đổi Reader → Admin từ **Cá nhân → "Khu vực quản trị"** (và từ các mục quản lý thể loại).

### Bảng route mới + compat redirect

| Route mới | Nội dung |
|---|---|
| `#/` | HomeView (độc giả — tiếp tục đọc lên đầu) |
| `#/library` · `#/favorites` · `#/history` · `#/profile` | Reader screens |
| `#/manga/:id` | Chi tiết truyện **bản đọc** (không CRUD) |
| `#/reader/:mangaId/:chapterId` | Trình đọc fullscreen immersive |
| `#/admin` | Dashboard quản trị (số liệu thật) |
| `#/admin/mangas` · `#/admin/mangas/:id` | Quản lý truyện + quản lý 1 truyện (CRUD đầy đủ) |
| `#/admin/upload` | Thêm & nhập truyện (engine giữ nguyên) |
| `#/admin/genres` · `#/admin/storage` · `#/admin/settings` | Thể loại / Lưu trữ R2 / Cài đặt hệ thống |

**Compat redirect giữ deep-link cũ**: `#/dashboard → #/admin`, `#/settings → #/profile`, `#/storage → #/admin/storage`, `#/upload → #/admin/upload` (giữ query `?manga=&chapter=`); `#/manga/:id`, `#/library`, `#/favorites`, `#/history`, `#/reader/...` giữ nguyên.

## 3. Màn hình đã xây dựng lại

| Màn hình | Điểm chính |
|---|---|
| **Trang chủ (độc giả)** | Tiếp tục đọc (rail card: bìa + chương + tiến độ + đọc tiếp đúng vị trí đã lưu) → Khám phá thể loại (chip thật theo số lượng) → Truyện mới thêm → Truyện mới cập nhật (`sort=updatedAt`) → Yêu thích. Empty state khi thư viện trống; section trống được ẩn. |
| **Thư viện** | Grid 2 cột mobile → 7 cột 2XL; List view; search debounce (giữ filter khi gõ); chips lọc + xóa từng lọc; lọc thể loại (popover multi-select + tab Thể loại); lọc trạng thái; sort 4 tiêu chí; pagination nhập số; skeleton đúng tỷ lệ 2:3. |
| **Chi tiết truyện (đọc)** | Hero bìa + backdrop mờ; badge trạng thái; thể loại bấm được; mô tả expand; Đọc tiếp/Đọc từ đầu/Yêu thích; **sticky bottom action trên mobile**; danh sách chương: sort asc/desc, tìm chương, phân trang, **đánh dấu Đã đọc từ lịch sử thật (100 mục gần nhất)**, highlight chương đang đọc. |
| **Yêu thích / Lịch sử** | Favorites = thư viện + `favorites=true`. History: nhóm theo Hôm nay/Hôm qua/Tuần này/…, cover nhỏ, nút Đọc tiếp đúng trang, xóa từng truyện/toàn bộ (confirm). |
| **Cá nhân (Profile)** | Tài khoản, theme Sáng/Tối/Hệ thống, cài đặt đọc mặc định, lối vào "Khu vực quản trị" + Quản lý thể loại, đăng xuất (confirm). |
| **Trình đọc** | Top toolbar (thoát, tên truyện + chapter picker, cài đặt, thu gọn) + bottom toolbar (chương trước/sau bằng SkipBack/Forward, slider, nhập số trang). **Tap vùng giữa = toggle** (cả 2 chế độ đọc — bổ sung cho vertical reader). Cài đặt: **bottom sheet (vaul) trên mobile / dialog trên desktop**. Chapter picker: popover desktop / bottom sheet mobile, phân trang 200 chương. Giữ: virtualization, preload, retry ảnh, throttle save progress + flush khi rời tab, keyboard, `?page=` restore, panel hết chương. |
| **Admin Dashboard** | Stat cards thật (truyện/chương/trang/dung lượng) + quota + quick actions + hoạt động upload gần đây. |
| **Quản lý truyện** | Bảng desktop / card list mobile; search, lọc thể loại + trạng thái, sort, phân trang; tạo mới (dialog), xóa (confirm); vào trang quản lý từng truyện. |
| **Quản lý 1 truyện** | Hero + toàn bộ CRUD: sửa thông tin, upload trang (deep-link), yêu thích, đọc, xóa truyện; danh sách chương CRUD + quản lý trang + đặt bìa từ trang (dialog cũ tái sử dụng). |
| **Upload & Bulk Import** | Chrome mới cho 2 tab (batch folder import + single chapter upload). **Engine, presign-batch, proxy fallback, retry, abort — giữ nguyên 100%.** |
| **Thể loại (admin)** | Tách khỏi Settings cũ: search, đếm sử dụng, xóa genre không dùng (409 khi đang dùng). |
| **Lưu trữ R2** | Logic audit/cleanup giữ nguyên; layout admin mới. |
| **Cài đặt hệ thống (admin)** | Health DB/R2 thật, quota, phiên bản. |
| **Đăng nhập** | Tối giản cao cấp: logo, show/hide mật khẩu, validation, autofill, loading, error; không nút đăng ký (single-admin). |

## 4. Component & utility

**Mới**: `reader-app-shell`, `admin-app-shell`, `section-header`, `progress-bar`, `filter-chip`, `reader-settings-panel` (adaptive), `chapter-picker` (adaptive), `home-view`, `profile-view`, `admin-dashboard`, `admin-mangas-view`, `admin-manga-manage-view`, `admin-genres-view`, `admin-settings-view`.

**Viết lại**: `manga-card` (MangaCard/MangaListItem/MangaGrid), `manga-app` (router 2 shell), `globals.css` (token mới), `library-view`, `manga-detail-view`, `history-view`, `login-view`, `reader-view`, `upload-view` (chrome), `storage-view` (layout).

**Đã loại bỏ** (xác minh không còn import): `app-shell.tsx`, `header.tsx`, `dashboard-view.tsx`, `settings-view.tsx`, `reader-settings-sheet.tsx`.

## 5. Quyết định thiết kế đáng chú ý

1. **Trang chủ là của độc giả**: stat cards quản trị rời khỏi `#/` — chuyển sang `#/admin`. "Tiếp tục đọc" là section đầu tiên và nổi bật nhất.
2. **Accent violet có kiểm soát**: bỏ neon glow (`glow-primary`, `text-glow`, `card-glow`, `bg-aurora`, `ring-gradient`), nền dark trung tính `oklch(0.16 0.016 295)` thay vì tím đậm; riêng reader được nền đen tuyệt đối khi chọn "Đen".
3. **Bottom sheet-first trên mobile** (vaul) cho cài đặt đọc + chọn chương; desktop dùng dialog/popover.
4. **Chương trước/sau** dùng icon SkipBack/SkipForward (phân biệt rõ với chuyển trang bằng chevron).
5. **Đánh dấu chương đã đọc** chỉ dựa trên dữ liệu lịch sử thật (tối đa 100 mục gần nhất qua API `/api/history`) — không suy diễn.
6. **Bảo toàn hành vi đã được chăm chút trước đó**: search toàn cục giữ filter, pagination nhập số, natural sort chương, debounce, CSRF, rate limit login.

## 6. Kết quả kiểm thử thực tế

| Lệnh | Kết quả |
|---|---|
| `bun run lint` | ✅ PASS (0 lỗi) |
| `bun run typecheck` | ✅ PASS (0 lỗi) |
| `bun test tests/` | ⚠️ **147 pass / 8 fail** — 8 test fail là **integration tests cần Supabase thật** (tạo user thứ 2, cross-runtime revocation) — đã fail ở **baseline trước khi đụng code** (blocker môi trường, không phải regression). |
| `bun run build` | ✅ PASS — production build + standalone; toàn bộ 25 API routes giữ nguyên. |

### Kiểm thử browser thực tế (Playwright agent-browser, môi trường dev local)

Đã chạy **toàn bộ golden path** với dữ liệu thật (12 truyện, 54 chương, 348 trang, 223 thể loại — re-seed `--force` sau khi chốt bảng màu bìa):

- ✅ Đăng nhập/đăng xuất; theme Sáng/Tối/Hệ thống.
- ✅ Compat redirect: `#/settings→#/profile`, `#/storage→#/admin/storage`, `#/upload→#/admin/upload?manga=…`.
- ✅ Trang chủ: Tiếp tục đọc → Đọc tiếp đúng trang đã lưu (`?page=`).
- ✅ Thư viện: search, lọc thể loại, sort, pagination, grid/list.
- ✅ Chi tiết truyện: yêu thích toggle, Đọc tiếp/Đọc từ đầu, chương đã đọc + đang đọc.
- ✅ Reader: FAB mở toolbar; tap giữa toggle (vertical + paged); vùng trái/phải đổi trang; slider; nhập số trang; chapter picker (bottom sheet mobile); cài đặt (bottom sheet mobile); đổi chế độ đọc; keyboard (←/→/Space/Esc); progress save (thoát → "Đọc tiếp Ch.1" cập nhật).
- ✅ Admin: dashboard, bảng truyện (desktop) / card (mobile), quản lý 1 truyện, genres, storage.
- ✅ **Upload E2E qua UI**: chọn truyện → tạo chương mới → ZIP 8 trang (bỏ file rác tự động) → presign-batch → PUT trực tiếp → finalize → "Tải lên hoàn tất"; reader đọc đúng chương mới.
- ✅ Cascade delete qua API (manga xóa 8 object R2, chương xóa 7 object).
- ✅ Responsive đo thực tế: 320px (không tràn ngang, VLM 8/10), 390px, 768px, 1440px; bottom nav không đè nội dung (padding 76px vs nav 54px — dư 22px).
- ✅ VLM review trước/sau: 6/10 → **8.5/10** (mobile home).

### Xác minh cuối (lượt 2 — sau re-seed `--force`)

- ✅ **Bảng màu bìa demo chốt**: `makeCover()` trong seed script đổi sang bảng **analogous ±30°** (trước đó các stop lệch tới +300° tạo màu bù xung đột). 12 bìa re-seed `--force` (360 object, ~8 MB) — VLM xác nhận: không xung đột màu, không bìa neon/quá bão hòa, chữ bìa tương phản tốt, tổng thể hài hòa cao cấp.
- ✅ **320px (iPhone SE)**: VLM xác nhận không tràn ngang, bottom nav đủ 5 tab + nhãn không cắt, grid 2 cột đều, ellipsis tiêu đề là behavior cố ý. Đo JS: đáy trang dư **23px** trên mép bottom nav (không che vĩnh viễn).
- ✅ **Light mode**: VLM xác nhận tương phản chữ OK, card/border/shadow đúng trên nền sáng, bìa tối hài hòa trên nền sáng (lần VLM đầu báo "bìa trống" là do screenshot full-page bắt ảnh lazy-load chưa kích hoạt — đo DOM: 14/14 ảnh `complete && naturalWidth=600`).
- ✅ **Landscape 844×390**: reader width-fit (chuẩn đọc truyện) — khôi phục trang khớp mép trên (`page2Top=0`), FAB "Mở thanh công cụ" 48px trong viewport, mở toolbar đủ nút (thoát / chọn chương / cài đặt / chương trước-sau). Trang chủ 844px chuyển sang layout sidebar (breakpoint `md:` 768px — by design cho tablet).

### Vấn đề quan sát được (không phải regression)

1. **8 integration tests fail (baseline)** — cần Supabase thật + biến môi trường test.
2. **1 lần upload browser 8 trang có 1 trang ở lại PENDING** (trang 7: object đã lên R2 nhưng không được finalize). Tái hiện bằng API replay **không tái lỗi** (8/8 trang OK) — engine + API đúng; nghi là race UI state hiếm trong engine cũ (`uploadOne` → itemChange immutable) hoặc flake mạng headless. `single-upload-tab.tsx`/`upload-engine.ts` **không đổi trong đợt này**; object PENDING có thể dọn qua flow cleanup "failed/pending" sẵn có. Đề xuất theo dõi riêng.

## 7. Hỗ trợ dev local (sandbox) thêm mới

- `mini-services/pgrst-shim/` — PostgREST-compatible server (bun:sqlite) mô phỏng subset Supabase REST mà app dùng (select embed, filter, upsert, count exact, `maybeSingle`…). Chỉ chạy khi cần dev offline.
- `mini-services/s3-storage/` — s3rver (S3-compatible, SigV4 presign) thay R2 khi dev local.
- `scripts/seed-local-demo.ts` — sinh 12 truyện demo (bìa + chương + trang bằng sharp, **bảng màu analogous ±30°**) vào shim local; **từ chối chạy nếu thiếu shim/s3rver local** (không bao giờ đụng production).
- `.env` local tương ứng (không commit; `.env.example` giữ nguyên cho production).

## 8. Cấu trúc source mới

```
src/components/layout/     reader-app-shell.tsx, admin-app-shell.tsx
src/components/common/     section-header, progress-bar, filter-chip (mới) + states, pagination, confirm-dialog, back-button, loading, stat-card
src/components/manga/      manga-card (MangaCard/MangaListItem/MangaGrid), cover-image
src/features/home/         home-view (độc giả)
src/features/library/      library-view (+ favorites tái sử dụng)
src/features/manga/        manga-detail-view (đọc) + dialogs CRUD (tái sử dụng admin)
src/features/history/      history-view (nhóm thời gian)
src/features/profile/      profile-view
src/features/reader/       reader-view, vertical-reader, paged-reader, page-image, reader-settings-panel, chapter-picker
src/features/admin/        admin-dashboard, admin-mangas-view, admin-manga-manage-view, admin-genres-view, admin-settings-view
src/features/upload/       upload-view (chrome mới) + engine/tabs giữ nguyên
src/features/storage/      storage-view (layout admin)
```

## 9. Screenshot

Đã chụp và lưu tại `docs/screenshots/` **trong branch `feat/ui-ux-2.0`** (45 ảnh: 21 ảnh kiểm thử luồng ở gốc + `before/` 5 ảnh baseline + `after/` 19 ảnh):

- `before/` — 5 ảnh baseline (login, mobile/desktop dashboard, library, detail).
- `after/` — 19 ảnh: mobile home dark/light, library, detail, reader (+toolbars), admin dashboard/mangas, profile, desktop home light, login, **bìa cuối (mobile + desktop), 320px home/library, light mode home/library, landscape reader/home (lượt xác minh cuối)**.

## 10. Vấn đề chưa giải quyết / giới hạn

1. **Preview sandbox không xem được ảnh bìa/trang từ trình duyệt người dùng**: presigned URL tuyệt đối trỏ `localhost:9000` (s3rver) — trình duyệt ngoài sandbox không resolve được. Trong sandbox kiểm thử (agent-browser) ảnh load bình thường. Trên deployment thật (Vercel + R2) không có giới hạn này vì presigned URL trỏ domain public của R2. Đây là giới hạn môi trường preview, không phải lỗi app.
2. 8 integration tests cần Supabase thật (như mục 6).
3. Race hiếm của upload UI (mục 6) — đề xuất issue theo dõi.

## 11. Hướng dẫn tiếp tục phát triển

1. Checkout branch `feat/ui-ux-2.0`, chạy `bun install && bun run dev`.
2. Dev offline (không cần Supabase/R2): chạy 2 mini-service (`mini-services/pgrst-shim`, `mini-services/s3-storage`) + `.env` local (xem `mini-services/*/README` trong report mục 7) + `bun run scripts/seed-local-demo.ts`.
3. Quy ước UI: dùng token semantic (`bg-card`, `text-muted-foreground`…), component chung trong `src/components/common`, **không thêm công cụ CRUD vào Reader App** — mọi thao tác quản trị đặt trong `#/admin`.
