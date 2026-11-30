# MangaReader 2.0 — UI/UX Rebuild Plan

> Tài liệu này là bản đồ triển khai của đợt đại tu toàn diện UI/UX (MangaReader 2.0).
> Cập nhật checklist sau mỗi phase để có thể tiếp tục nếu context bị giới hạn.

## 1. Audit Summary (Phase 1 — HOÀN TẤT)

### Kiến trúc hiện tại

- **Next.js 16 App Router**, SPA 1 trang (`src/app/page.tsx`) + **hash router tự viết** (`src/lib/client/hash-router.ts`) — user chỉ thấy route `/`.
- **Auth single-admin**: Supabase Auth (production) / Local JWT (dev) — httpOnly cookie `tsundoku_*`, auto-refresh qua `src/lib/client/api.ts`. `requireAdmin()` server-side cho mọi API. KHÔNG được đụng vào.
- **DB**: Prisma — SQLite (dev, `db/custom.db`) / Supabase Postgres (prod, schema riêng + migration SQL + RLS). KHÔNG được đụng schema.
- **Storage**: Cloudflare R2 (S3-compatible, `forcePathStyle`) — presigned PUT/GET, batch presign, proxy fallback. Upload engine: `src/features/upload/upload-engine.ts` + `uploadViaProxy`/`putToR2`. KHÔNG được đụng logic upload/presign/quota/finalize.
- **State**: Zustand (`auth-store`, `reader-store`) + TanStack Query (`hooks/queries.ts`).
- **UI hiện tại**: shadcn/ui (New York) + Tailwind 4 + framer-motion + mascot mèo + theme tím neon "Tsundoku".

### Routes hiện tại (hash)

| Route | View | Ghi chú |
|---|---|---|
| `#/` `#/dashboard` | DashboardView | Trộn reader + admin stats |
| `#/library` | LibraryView | search/genre/status/sort/pagination |
| `#/favorites` | FavoritesView | = LibraryView favoritesOnly |
| `#/history` | HistoryView | phân trang |
| `#/storage` | StorageView | audit + cleanup (admin) |
| `#/settings` | SettingsView | tài khoản + theme + thể loại + health (trộn) |
| `#/upload` | UploadView | batch import + single upload |
| `#/manga/:id` | MangaDetailView | chi tiết + CRUD admin trộn lẫn |
| `#/reader/:mangaId/:chapterId` | ReaderView | fullscreen, không shell |

### Danh sách API (bảo toàn 100%)

- `POST /api/auth/login|logout|refresh`, `GET /api/auth/me`
- `GET/POST /api/mangas`, `GET/PATCH/DELETE /api/mangas/[id]`, `POST /api/mangas/[id]/favorite`, `GET/PUT /api/mangas/[id]/cover`, `POST /api/mangas/[id]/cover/from-page`, `GET /api/mangas/check-duplicate`, `GET/POST /api/mangas/[id]/chapters`
- `GET/PATCH/DELETE /api/chapters/[id]`, `GET/DELETE /api/chapters/[id]/pages`, `GET/DELETE /api/chapters/[id]/pages/[pageId]`, `GET /api/chapters/[id]/reader`
- `GET/POST/DELETE /api/history`, `PUT /api/progress`
- `GET /api/dashboard`, `GET /api/genres`, `DELETE /api/genres/[id]`
- `GET /api/storage/stats|audit`, `POST /api/storage/cleanup`
- `POST /api/uploads/presign|presign-batch|direct|abort`
- `GET /api/health`, `GET /api/health/ready`

### Vấn đề UI/UX chính (cần giải quyết)

1. Reader experience và admin trộn lẫn ở mọi màn hình (dashboard là bảng điều khiển admin; trang chi tiết truyện có nút CRUD; sidebar có "Thêm truyện", Lưu trữ).
2. Bottom nav mobile hiện 5 tab nhưng thiếu "Cá nhân"; "Thêm truyện" (admin) chiếm 1 tab của reader.
3. Không có trang chủ dành cho độc giả; "Tiếp tục đọc" chỉ là rail nhỏ.
4. Reader toolbar chỉ có 1 hàng ở dưới; thiếu top toolbar độc lập; settings là Sheet bên phải (không hợp mobile).
5. Theme tím neon + glow + mascot dày đặc → cảm giác "AI template" ngược với hướng premium tối giản.
6. Thiếu light mode thực sự cân bằng, thiếu tùy chọn theme theo hệ thống (`enableSystem=false`).

## 2. Thiết kế mục tiêu — "Premium Manga Reader, Native Mobile App, Modern Minimalism"

### Nguyên tắc

- Mobile-first thật (bottom nav 5 tab, bottom sheet, touch target ≥ 44px, safe-area).
- Cover truyện và trang truyện là trung tâm; UI tự ẩn; metadata tối thiển.
- Dark premium mặc định (nền tối trung tính tím-indigo, KHÔNG đen tuyệt đối toàn app); reader được dùng đen tuyệt đối.
- Light mode hoàn chỉnh; tùy chọn Sáng/Tối/Hệ thống (`enableSystem` bật lại).
- Accent **violet** dùng có kiểm soát (active state, primary action, progress), không glow tán xạ.
- Icon Lucide đồng nhất; bo góc vừa (12–16px); border tinh tế; shadow nhẹ; chuyển động có mục đích, tôn trọng `prefers-reduced-motion`.
- Không gradient lòe loẹt, không glassmorphism lạm dụng, không card lồng nhau.

### Design tokens (globals.css mới)

- Semantic tokens giữ chuẩn shadcn (background/card/muted/accent/border/ring/destructive/sidebar-*), tinh chỉnh giá trị OKLCH: nền dark `oklch(0.145 0.014 295)` (không đen tuyệt); surface tách bậc rõ; violet primary `oklch(0.62 0.19 296)`.
- Z-index scale, duration/easing, radius scale (sm 8 / md 10 / lg 12 / xl 16 / 2xl 20), spacing nhịp 4/8/12.
- Focus ring rõ (2px), disabled/loading/empty/error states chuẩn hóa.

## 3. Kiến trúc UI mới

### A. Reader App Shell — `#/` namespace

- Bottom nav (mobile) 5 mục: **Trang chủ / Thư viện / Yêu thích / Lịch sử / Cá nhân**.
- Desktop: sidebar gọn (logo, 5 mục nav, search, theme, user card + đăng xuất).
- Tablet (md): dùng sidebar (giữ md:hidden logic hiện có).
- Header: sticky, blur nhẹ, logo + search + theme toggle.
- KHÔNG có: upload, storage, CRUD, genre admin.

Routes:

| Route | View |
|---|---|
| `#/` | HomeView (độc giả) |
| `#/library` | LibraryView |
| `#/favorites` | FavoritesView (= Library favoritesOnly) |
| `#/history` | HistoryView |
| `#/profile` | ProfileView (tài khoản, theme, cài đặt đọc, vào quản trị, đăng xuất) |
| `#/manga/:id` | MangaDetailView (bản đọc — không CRUD) |
| `#/reader/:mangaId/:chapterId` | ReaderView (fullscreen immersive) |

### B. Admin App Shell — `#/admin` namespace

- Sidebar riêng (desktop) + drawer (mobile): Tổng quan / Truyện / Thêm truyện / Thể loại / Lưu trữ / Cài đặt hệ thống + nút "Xem ứng dụng đọc".
- Mobile: header riêng có nút menu (drawer), KHÔNG bottom nav reader.

Routes:

| Route | View |
|---|---|
| `#/admin` | AdminDashboard (stats thật + quick actions + recent uploads) |
| `#/admin/mangas` | AdminMangasView (bảng desktop / list mobile, search/filter/sort/pagination, CRUD) |
| `#/admin/mangas/:id` | AdminMangaManageView (manga form + chapter CRUD + pages + cover) |
| `#/admin/upload` | UploadView (giữ nguyên engine + tabs, đổi chrome) |
| `#/admin/genres` | AdminGenresView (tách từ settings cũ) |
| `#/admin/storage` | StorageView (giữ logic audit/cleanup, đổi layout) |
| `#/admin/settings` | AdminSettingsView (health, quota, thông tin hệ thống) |

### C. Compat redirects (giữ deep-link cũ hoạt động)

- `#/settings` → `#/profile`
- `#/storage` → `#/admin/storage`
- `#/upload` → `#/admin/upload` (giữ query `?manga=&chapter=`)
- `#/dashboard` → `#/admin`
- `#/manga/:id`, `#/library`, `#/favorites`, `#/history`, `#/reader/...` giữ nguyên.

## 4. Checklist triển khai

> TRẠNG THÁI: HOÀN TẤT (xem `docs/UI_UX_REBUILD_REPORT.md` — kết quả lint/typecheck/test/build + kiểm thử thực tế)

### Phase 1 — Audit ✅
- [x] Clone repo, đọc toàn bộ cấu trúc, features, hooks, services, types, API routes.
- [x] Xác định ranh giới presentation vs business logic.

### Phase 2 — Foundation
- [x] `src/app/globals.css` — design tokens mới (dark/light), utilities (safe-area, scrollbar, reader-bg, skeleton shimmer), reduced-motion.
- [x] `Providers`: bật `enableSystem`, defaultTheme dark.
- [x] Shared components: `SectionHeader`, `PageHeader`, `MangaCard` (reader), `MangaListItem`, `ChapterListItem`, `ProgressBar`, `FilterChip`, `EmptyState`/`ErrorState` (giữ, tinh chỉnh), `Skeleton` patterns.

### Phase 3 — Architecture
- [x] `reader-app-shell.tsx` (bottom nav + sidebar + header).
- [x] `admin-app-shell.tsx` (sidebar + mobile drawer + header).
- [x] `manga-app.tsx` mới: route table 2 shell + compat redirect + 404.
- [x] Xóa `app-shell.tsx`, `header.tsx` cũ sau khi không còn import.

### Phase 4 — Reader Experience
- [x] HomeView: Tiếp tục đọc (rail cover + progress + nút đọc tiếp, vị trí đã lưu), Truyện mới thêm, Truyện mới cập nhật (sort=updatedAt), Yêu thích gần đây, Khám phá thể loại; empty states đúng; KHÔNG banner giả.
- [x] LibraryView: grid 2 cột mobile → nhiều cột desktop; grid/list toggle; search debounce (giữ hành vi giữ-filter); chips lọc; sort; pagination; skeleton đúng tỷ lệ.
- [x] MangaDetailView (đọc): hero cover + blur backdrop, badge trạng thái, thể loại bấm được, mô tả expand, nút Đọc tiếp/Đọc từ đầu/Yêu thích; sticky bottom action (mobile); danh sách chương: đánh dấu đã đọc (theo progress thật), highlight chương đang đọc, sort asc/desc, tìm chương, phân trang; KHÔNG nút CRUD.
- [x] FavoritesView, HistoryView (nhóm theo thời gian nếu dữ liệu cho phép — giữ API page; design list item mới, nút đọc tiếp, xóa từng mục/toàn bộ).
- [x] ProfileView: avatar chữ, email, theme (Sáng/Tối/Hệ thống), cài đặt đọc mặc định (liên kết), mục "Khu vực quản trị", đăng xuất.
- [x] LoginView: tối giản cao cấp, logo, show/hide mật khẩu, validation, autofill, không nút đăng ký.

### Phase 5 — Reading Engine UI
- [x] Immersive: reader luôn fullscreen, không shell, safe-area.
- [x] Top toolbar: back, tên truyện + chương, chọn chương (bottom sheet/drawer), cài đặt.
- [x] Bottom toolbar: chương trước/sau, slider trang, nhập số trang, chế độ đọc nhanh.
- [x] Chạm vùng giữa = toggle toolbar (giữ); FAB sách khi toolbar ẩn (mobile); keyboard desktop giữ nguyên.
- [x] ReaderSettingsSheet: bottom sheet (mobile) / dialog (desktop); giữ đủ: mode, fit, direction, background, gap, preload.
- [x] Giữ virtualization vertical reader, preload paged, retry ảnh, save progress (throttle, flush), kết thúc chương → panel chương tiếp.
- [x] Chuyển từ chi tiết truyện vào reader: khôi phục trang đã lưu (giữ query `?page=`).

### Phase 6 — Admin Experience
- [x] AdminDashboard: stat cards thật (truyện/chương/trang/dung lượng + quota), quick actions (Thêm truyện, Nhập hàng loạt, Kiểm tra lưu trữ), recent uploads.
- [x] AdminMangasView: search, filter status, sort, pagination; bảng desktop / card list mobile; thao tác sửa (vào trang quản lý truyện), xóa (confirm).
- [x] AdminMangaManageView: hero truyện + các action CRUD (sửa thông tin, xoá, cover), danh sách chương + CRUD + quản lý trang + upload thêm (deep-link upload giữ tham số).
- [x] UploadView: giữ 2 tab + engine + toàn bộ logic; đổi chrome theo design mới; giữ deep-link `?manga=&chapter=`.
- [x] AdminGenresView: search, đếm sử dụng, xóa genre không dùng (giữ confirm + API).
- [x] StorageView: giữ audit chunked + 3 mode cleanup + dry-run mặc định; layout admin; stats + per-manga + largest files (mobile card).
- [x] AdminSettingsView: health DB/R2, quota, thông tin phiên bản.

### Phase 7 — Responsive & Polish
- [x] Kiểm tra 320→1920; portrait/landscape; safe-area; keyboard ảo; sticky header/footer; dialog cuộn được.
- [x] Dark/light/system; contrast AA; focus-visible; aria cho icon button; prefers-reduced-motion.

### Phase 8 — Testing & Optimization
- [x] `bun run lint` (sạch), `bun run typecheck` (sạch), `bun test` (147 pass / 8 fail — 8 test integration cần Supabase/R2 thật, blocker môi trường có sẵn, xem REPORT), `bun run build` (đạt).
- [x] Browser E2E trên dev server local (login, reader/admin switch, library filter, favorite, history, reader navigation, upload ZIP, dark/light).
- [x] Kiểm tra không có API call trùng lặp mới, không layout shift.
- [x] Responsive cuối: 320px (không tràn ngang, bottom nav 5 tab đủ chạm), light mode (tương phản OK), landscape 844x390 (reader width-fit + FAB 48px + toolbar đầy đủ; đáy trang dư 23px trên bottom nav — đo bằng JS).
- [x] Chốt bảng màu cover demo (analogous ±30°, đã re-seed --force 12 truyện + VLM xác nhận không xung đột/không neon).

### Phase 9 — Cleanup & Handover
- [x] Xóa file UI cũ không dùng (app-shell, header, dashboard-view cũ, settings-view cũ...).
- [x] `docs/UI_UX_REBUILD_REPORT.md`.
- [x] Push branch `feat/ui-ux-2.0` + PR **#23** (không tự merge).

## 5. Ràng buộc an toàn (đọc lại trước khi code)

- KHÔNG đổi: API routes, Prisma schema, auth/session/CSRF, R2 logic, upload engine core, hash-router contract (chỉ thêm).
- KHÔNG reset DB/xóa dữ liệu; KHÔNG chạy cleanup thật trên R2 production.
- KHÔNG mock data trong app; chỉ seed cho môi trường dev local (script riêng, chặn endpoint không phải localhost).
- Giữ tên cookie `tsundoku_*`, giữ `zustand persist` key (`tsundoku-reader-settings`).
