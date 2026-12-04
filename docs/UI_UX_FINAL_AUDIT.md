# MangaReader 2.0 — Final Independent Audit (UI/UX + QA + Hardening)

> Báo cáo kiểm định độc lập sau khi review agent trước đó.
> Ngày: 2026-11-29 · Branch: `feat/ui-ux-2.0` (bắt đầu từ commit `84c2ddc`) · PR #23.
> Phương pháp: review code độc lập (4 sub-agent: reader / views / admin+upload / security) + **kiểm thử browser thật** (agent-browser, Chromium headless) + **đối chiếu DB thật** (pgrst-shim SQLite) + **upload/cascade-delete thật** (s3rver) + build production thật.

## Kết luận: ✅ READY WITH KNOWN LIMITATIONS

- **Tất cả P0 và P1 đã được sửa và xác minh lại bằng thao tác thật trong browser** (không chỉ đọc code).
- Các P2 có ảnh hưởng người dùng đã sửa; P3 sửa khi chi phí thấp, còn lại liệt kê minh bạch ở mục 7.
- Lint sạch, typecheck sạch, production build + standalone server chạy thật, 147/155 test pass — 8 test fail là **baseline environment blocker** (đã chứng minh bằng cách chạy lại trên `main` cùng môi trường: kết quả 147/8 y hệt, xem mục 6).
- Giới hạn còn lại (mục 7) đều là vấn đề dev-sandbox hoặc tối ưu máy chủ đã có từ trước, không chặn merge.

---

## 1. Independent Code Review — phát hiện & sửa

Review độc lập 100% diff `origin/main...feat/ui-ux-2.0` (69 file, +6.2k/−2.4k dòng) + đọc toàn bộ features/views/hooks/services. **Xác nhận lại tuyên bố của agent trước:** upload engine (`upload-engine.ts`, `single-upload-tab.tsx`, `batch-import-tab.tsx`, `folder-parser.ts`, `cover-upload.ts`) và toàn bộ `src/app/api/`, `src/lib/`, `services/` **byte-identical với main** (diff rỗng) — không đụng backend.

### P0 — Critical (ĐÃ SỬA + XÁC MINH BROWSER)

**F1 · Progress save không gắn với chương — có thể ghi số trang chương cũ vào chương mới.**
`reader-view.tsx` cũ: timer capture `page/fraction` lúc hẹn nhưng resolve `doSaveRef` lúc **bắn** — luôn trỏ binding **mới nhất**. Chuyển chương là đổi prop (không remount) nên pending của chương A có thể lưu với `chapterId` của chương B (server upsert theo `user_id+manga_id` → hỏng luôn con trỏ "Tiếp tục đọc"), hoặc bị drop im lặng khi payload mới chưa về.
**Fix:** pipeline theo chapter-scope — `pendingRef` luôn kèm `{mangaId, chapterId, page, fraction}` của sự kiện; flush ngay khi `chapterId` prop đổi (pending vẫn mang chapterId cũ).
**Xác minh:** đọc chương 3 → cuộn trang 4 → chuyển sang chương 2 trong <3.5s → DB: chương 3 lưu trang 4 (đúng chương cũ), chương 2 khôi phục về trang 1. Lặp lại lần 2 (trang 2): history `ch3@2` + `ch2@1` — đúng.

### P1 — High (ĐÃ SỬA + XÁC MINH BROWSER)

**F2 · Flush lưu vị trí "đã lưu cuối", không phải vị trí "đang xem mới nhất"** → đọc nhanh (đổi trang <3.5s/lần) xong thoát sẽ mất tiến độ.
**Fix:** flush đọc `pendingRef` (giá trị mới nhất). **Xác minh:** cuộn tới trang 4 → Esc sau 0.8s → DB ghi trang 4 ngay (không chờ 3.5s, không mất).

**F3 · `?page=` không được ghi lại** → F5 giữa chương quay về vị trí cũ hơn progress đã lưu.
**Fix:** `syncRoutePage` ghi `?page=` bằng replaceState mỗi khi lưu tiến độ — **kèm điều kiện vẫn đang đứng đúng chương** (lần đầu viết thiếu guard đã tự bắn lỗi khi test chuyển chương: số trang chương cũ ghi vào URL chương mới → đã bắt và sửa ngay trong phiên; đây là lý do phải test thật).
**Xác minh:** cuộn giữa chương 110 trang → URL `?page=52` → F5 → khôi phục đúng scrollTop 30243 (trang 51/110).

**F4 · Vòng lặp refetch vô hạn khi ảnh hỏng thật** — mỗi refetch sinh presigned URL mới → `attempt` trong PageImage reset → lỗi lại → refetch… (object bị xóa khỏi R2 trong khi DB còn row là kịch bản thật).
**Fix:** budget tối đa **2 lần tự refetch/chương**; nút "Lấy URL mới" (manual) luôn được phép; `onSourceError` trả về boolean để PageImage hiển thị trạng thái lỗi thay vì treo "loading" (lỗi thứ 2 tự phát hiện khi test — budget từ chối nhưng không set error state → đã sửa).
**Xác minh:** xóa 1 object khỏi s3rver → đọc trang đó: đúng 2 refetch rồi **dừng hẳn** (đếm request trong log đứng yên), UI hiện khung lỗi + nút retry; khôi phục object + bấm retry → ảnh tải lại bình thường. Screenshot: `screenshots/final-audit/reader-broken-image-error-state.png`.

### P2 — ĐÃ SỬA (fix code + phần lớn xác minh browser)

| # | Vấn đề | Sửa |
|---|---|---|
| 1 | GlobalSearch: debounce timer leak khi unmount — user đang đọc có thể bị "gat" về `/library` sau 400ms | Cleanup timer khi unmount |
| 2 | MangaDetail giữ `chapterSearch/chapterPage` cũ khi đổi truyện (hash-edit giữa 2 truyện không remount) | Reset theo `mangaId` + kẹp trang khi `totalPages` giảm |
| 3 | `useSaveProgress` không invalidate → "Tiếp tục đọc"/"Đã đọc" stale 30–60s | onSuccess invalidate `dashboard/mangas/manga/history` (kèm read-marks) |
| 4 | History: xóa mục cuối trang cuối → rơi empty state "Chưa có lịch sử" sai | Kẹp trang như Library |
| 5 | AdminMangas: xóa truyện cuối trang cuối → dead-end empty state | Kẹp trang theo `totalPages` |
| 6 | Deep-link `?manga=&chapter=` bị effect "đổi truyện" ghi đè `NEW_CHAPTER` | Tiêu thụ deep-link 1 lần qua ref |
| 7 | `/admin/upload` tràn ngang **137px tại 320px** (grid min-content của khối `<pre>` cấu trúc thư mục + tab list quá rộng) — lỗi tràn ngang duy nhất tìm được ở mọi màn hình | `grid-cols-[minmax(0,1fr)]` (pre cuộn nội bộ) + TabsList `flex-nowrap overflow-x-auto` + nhãn ngắn hơn. **Xác minh: ow=0 tại 320** |
| 8 | **Fullscreen bị mất trong đợt rebuild** (comment cũ vẫn ghi "giữ fullscreen") | Khôi phục đầy đủ: nút toolbar + phím `F` + tự thoát fullscreen khi exit reader. **Xác minh browser** |
| 9 | Paged mode: ảnh trang cuối **không bao giờ hiển thị** — panel "Hết chương" thay thế ngay | Panel chỉ hiện sau thao tác "next" TẠI trang cuối; "Trang trước" quay lại đúng ảnh trang cuối. **Xác minh browser** |
| 10 | RTL không bao giờ tới được panel kết thúc (lỗi có từ main) | Edge theo hướng đọc (`ltr: pageCount`, `rtl: 1`). **Xác minh browser: "Hết chương 1" hiện đúng ở RTL** |
| 11 | `goToUploadAfterCreate` là prop chết (khai báo, không bao giờ dùng) | Wire: sau khi tạo truyện → `/admin/upload?manga=<id>` |
| 12 | `syncRoutePage` (mới) bắn event routestate đồng bộ → React warning `useInsertionEffect must not schedule updates` + re-render router không cần | `replaceRouteSilently` dùng method gốc (không dispatch). **Xác minh: 0 warning trong console, ?page= vẫn ghi đúng** |

### P3 — ĐÃ SỬA (quick wins)

- `queryInt` chấp nhận 0/số âm làm số trang → kẹp ≥1; xóa 2 export chết (`useRouteKey`, `useNavigationBlocker`).
- `sourceUrl` (từ info.txt trong ZIP) render làm `<a href>` với scheme bất kỳ → self-XSS `javascript:` (P3 vì single-admin + cookie httpOnly). Giờ chỉ render link khi `http(s)`, còn lại text thuần.
- `chapter-pages-dialog` điều hướng `/upload` (legacy redirect hop + flash NotFound) → `/admin/upload` trực tiếp.
- Framer-motion `layoutId` trùng giữa sidebar desktop + drawer mobile (cùng mount đồng thời) → `useId` duy nhất/tuần tự.
- Filter chip ở AdminMangas không reset trang khi gỡ → reset về 1.
- Hàng bảng desktop không dùng được bằng bàn phím → `tabIndex + Enter`.
- Mini-services bind `0.0.0.0` không auth → chuyển `127.0.0.1` (loopback).
- `s3-storage` chạy `bun --hot` → s3rver chết ngầm mỗi khi sửa file (port không nhả kịp) → bỏ `--hot` + ghi chú README.
- Import `useMemo` chết trong reader-view; biến `atEnd/isLast` chết trong paged-reader.

## 2. Mobile UX Audit (browser thật, đo bằng JS)

**Overflow ngang** (`scrollWidth − clientWidth`) quét **12 màn hình × 8 viewport** (320/360/375/390/414/430/768 + landscape 844×390): **0px ở tất cả** sau khi sửa `/admin/upload` (trước đó 137px tại 320px — lỗi duy nhất).

- **Touch target**: bottom nav 5 tab = **78×53px** mỗi tab (>44px).
- **Bottom nav không che nội dung**: `main` có padding đáy 76px vs nav 54px (dư 22px).
- **Light mode** (toggle thật trong browser): tương phản card/border/shadow đạt — screenshot `mobile-home-390-light.png`.
- **Landscape 844×390**: reader khôi phục đúng trang đã lưu sau xoay + reload (page 3); home chuyển layout md breakpoint đúng thiết kế tablet.
- Screenshot đầy đủ trong `docs/screenshots/final-audit/` (16 màn hình: home dark/light, library, manga detail, history, profile, admin dashboard/mangas/upload/genres/storage/settings, 320px, landscape reader, broken-image error state).

## 3. Premium Visual Polish

- Nâng cấp bìa demo test: bộ 12 truyện seed dùng bảng màu analogous ±30° — duy trì nguyên trạng (đã được đợt trước chốt; đợt audit này không đổi).
- Trạng thái loading/empty/error được kiểm tra thật ở các màn chính (kèm trạng thái lỗi ảnh riêng của reader — có nút "Lấy URL mới").
- Không phát hiện button chết/placeholder: mọi nút được bấm hoặc static-check (tham khảo các luồng đã test ở mục 4–5).

## 4. Reader Stress Test (ưu tiên cao nhất — toàn bộ THẬT)

| Kịch bản | Kết quả |
|---|---|
| Chương 1 trang (webtoon) | Render đúng ảnh 800×8000 (fit-width 3900px trong viewport 390) |
| Chương 5–8 trang (6 truyện seed) | Đọc/cuộn/đổi chương/restore OK |
| **Chương 110 trang** (tạo bằng upload ZIP thật) | Virtualization chỉ mount 4–6 ảnh; nhảy tức thời tới cuối **0ms**; badge trang đúng (109/110); heap ổn định 36–51MB trước/sau cuộn nhanh |
| Reload giữa chương | Khôi phục chính xác scrollTop 30243 → trang 51/110 (`?page=52`) |
| Chuyển chương liên tục | Flush chương cũ + restore chương mới đúng (xem F1) |
| Cuộn nhanh (10000→45000px) | Không jank, không mất vị trí, heap không phình |
| Vuốt trái/phải, tap vùng giữa (mobile) | Toggle toolbar + đổi trang (đã có từ đợt trước, re-verify) |
| **Đọc nhanh <3.5s/trang rồi thoát** | **Không mất vị trí** (F2 fix, đo bằng timestamp DB) |
| Ảnh hỏng thật (object xóa khỏi R2) | Error state + budget chặn vòng lặp + manual retry hoạt động (F4) |
| Presigned URL hết hạn (mô phỏng bằng object chết + URL mới mỗi refetch) | Tự heal ≤2 lần rồi hiện lỗi rõ ràng |
| Fullscreen | Nút + phím F + thoát tự động khi exit reader (khôi phục tính năng bị mất) |
| Paged + RTL | Trang cuối hiển thị trước panel; RTL tới được panel kết thúc (2 lỗi được sửa trong phiên này) |
| Keyboard ←/→/Space/Esc/F | Đủ, trừ đúng trường hợp focus đang ở input/button (by design) |

## 5. Upload & Storage Regression (toàn bộ THẬT trên s3rver + shim)

| Kịch bản | Kết quả |
|---|---|
| Upload ZIP 110 ảnh (tạo bằng sharp, 110 JPEG thật) | Parse đúng 110 (natural sort, lọc file rác), presign-batch → R2 PUT → finalize 201 |
| **Upload đứt giữa chừng** (s3rver chết giữa phiên — sự cố thật trong sandbox) | UI đúng: "Thử lại 31 trang lỗi" / "Hoàn tất với 79 trang" / dọn dẹp — KHÔNG treo, KHÔNG giả vờ thành công |
| **Retry sau lỗi** | Bấm "Thử lại 31 trang lỗi" → 110/110 hoàn tất |
| Finalize tự động (sau upload sạch) | `POST /pages 201`, DB: 110 rows, 110 object CONFIRMED |
| Upload ảnh rời (webtoon 8000px) | OK qua tab "Ảnh rời" |
| Deep-link `?manga=` | Mở đúng tab single + preselect truyện + gợi ý số chương |
| Rời trang giữa upload | Hủy engine + abort PENDING (giữ nguyên hành vi main — không có background upload) |
| Quota | Hiển thị 9.1MB/100GB thật từ `/api/storage/stats` |
| Storage audit (quét thật 459 object) | Hoàn tất, 0 mồ côi; nút "Dọn mồ côi" disable đúng |
| **Dry-run cleanup** | Chạy `dryRun:true` trước, yêu cầu confirm dialog; đúng mô tả "không có phiên upload gián đoạn quá 24h" → từ chối dọn 110 object PENDING mới 30 phút (24h protection window hoạt động) |
| **Cascade delete** | Xóa "Stress Test Manga" (3 chương, 111 trang, 221 object): DB = 0 manga/0 chapter/0 page/0 storage_object; **thư mục R2 trên đĩa cũng biến mất** |

## 6. Security Audit

Không có P0/P1/P2. Xác minh độc lập: mọi route mutate đều qua `requireAdminMutation/Destructive` + `assertSameOrigin` (34 route file); CSRF nguyên vẹn (diff backend rỗng); cookie httpOnly/sameSite= lax/secure(prod); ZIP path traversal **không thể** (object key sinh server-side theo UUID + kiểm tra namespace + prefix + HeadObject verify); upload validation nhiều lớp (MIME allowlist, 100MB, Content-Length+Type ký vào presign, proxy đếm byte + hard abort, finalize verify); secret sạch trong git history; **production từ chối `AUTH_PROVIDER=local`** — xác minh thật bằng standalone server (login trả 500 `config_invalid` đúng thiết kế).

Đã sửa 1 P3 security: `sourceUrl` javascript: scheme (mục 1). ~~Còn lại P3 hardening (không sửa trong PR UI — đề xuất issue riêng): rate-limiter fail-open + fixed-window race; layer-2 session check là no-op ở PG (doc drift); gợi ý `__Host-` cookie prefix.~~

> **Cập nhật lượt 5 (2026-11-30): cả 3 mục P3 hardening còn lại ĐÃ SỬA** trong PR `feat/hardening-p3`:
> - **fixed-window race**: hàm SQL atomic `rate_limit_hit()` (migration 0003, SECURITY DEFINER, chỉ service_role EXECUTE) + RPC-first + fallback client-side — hết cửa sổ race select→update. Fail-open được ghi rõ là LỰA CHỌN THIẾT KẾ (protection-in-depth, không phải lớp xác thực).
> - **layer-2 session no-op → fail-closed thật**: `verifyActiveSession` khi DATABASE_URL=PG sẽ trích `session_id` từ JWT, query `auth.sessions` qua Prisma `$queryRaw` tham số hóa (timeout 3s, lỗi/thiếu claim → `unavailable` → TỪ CHỐI) — khớp lại hợp đồng tài liệu của `requireAdminDestructive` + runbook §5.
> - **`__Host-` cookie prefix**: access = `__Host-tsundoku_at` (ép Secure + path=/ + không Domain), refresh = `__Secure-tsundoku_rt` (giữ path=/api/auth hẹp). Dev/test giữ tên cũ (http/NODE_ENV≠production).

## 7. Known Limitations (minh bạch, không bị che)

1. **8 integration tests fail = baseline environment blocker** (không phải regression): đã chạy lại **trên `main` cùng môi trường** → cũng 147 pass/8 fail, cùng 8 test. Tất cả 8 test gọi thẳng GoTrue thật (`$SUPABASE_URL/auth/v1/*` — tạo user bằng service key, token grant, revoke-check); pgrst-shim chỉ mô phỏng `/rest/v1/*` → trả 404. **Không có Supabase/R2 thật cô lập trong sandbox này để chạy 8 test đó** (giới hạn xác minh — không thể xanh hóa mà không mock/giả kết quả).
2. **3× `GET /api/chapters/:id/reader` mỗi lần mở chương ở dev mode** — xác minh giống hệt trên main (6 fetch/reload cả hai nhánh) → dev-only (Turbopack/dev-overlay), không tái hiện trên production build.
3. S3rver mini-service chết khi `bun --hot` reload file → đã bỏ `--hot` + README (chỉ ảnh hưởng dev sandbox).
4. Preview sandbox ngoài trình duyệt trong sandbox không load được ảnh presigned `localhost:9000` (giới hạn môi trường, đã ghi rõ từ đợt trước; production R2 không gặp).
5. ~~P3 deferred (đề xuất issue, không chặn): chapter search trong detail chỉ lọc trong trang hiện tại (50 mục); read-marks cap 100 mục; `MangaGridSkeleton` import chéo feature; rate-limiter atomic upsert.~~ **→ ĐÃ SỬA HẾT (lượt 5, 2026-11-30):** chapter search chuyển sang server-side lọc TOÀN BỘ chương trước phân trang (endpoint `/api/mangas/:id/chapters` nhận `q`); read-marks bỏ cap 100 qua endpoint riêng `/api/mangas/:id/read-chapter-ids` (fetchAllRows không giới hạn); `MangaGridSkeleton` tách ra `components/manga/`; rate-limiter atomic (migration 0003 + RPC + fallback).
6. ~~409 Conflict khi xóa genre đang dùng: dialog giữ nguyên text "xóa an toàn" trong khi toast báo đang dùng (đã có từ trước, cosmetic).~~ **→ ĐÃ SỬA (lượt 5):** dialog mô tả trung thực cả hai kết quả (chưa dùng → xóa được; đang dùng → bị chặn kèm cảnh báo).

## 8. Performance Audit (đo thật)

| Chỉ số | Giá trị |
|---|---|
| Production build client JS | **1.4MB** / 33 chunks (chunk lớn nhất 740KB vendor, 224KB react-dom) |
| Dev home DCL / Load | 101ms / 312ms |
| Reader heap (110 trang, cuộn nhanh) | 36–51MB, ổn định |
| Virtualization 110 trang | 4–6 ảnh mount |
| Nhảy tới cuối 110 trang | 0ms, không jank |
| Production standalone server | GET / 200 trong **45ms** (so dev ~150ms+); health OK; security config enforce |
| Query cache | Các fix invalidate đúng scope (mục 1-P2.3); không thấy refetch dư ngoài 3× dev-mode đã ghi ở mục 7.2 |

## 9. Final Validation

| Lệnh | Kết quả |
|---|---|
| `bun run lint` | ✅ 0 lỗi |
| `bun run typecheck` | ✅ 0 lỗi |
| `bun test tests/` | ✅ 147 pass / 8 fail — 8 fail là baseline env blocker (mục 7.1, đã chứng minh bằng main) |
| `bun run build` | ✅ 25 API routes + standalone |
| Standalone production server (PORT=3001) | ✅ Serve SPA 200/45ms, health OK, login từ chối đúng local-provider (security control), render login screen trong browser thật |

## 10. Git & Bàn giao

- Toàn bộ công việc audit được commit cục bộ trên `feat/ui-ux-2.0` thành **5 commit nhỏ, đúng scope** (fix reader P0/P1 → views P2/P3 → admin/security/dev-env → upload mobile overflow → báo cáo + 16 screenshot `docs/screenshots/final-audit/`).
- Không force push, không ghi đè thay đổi người khác, không merge, không deploy.
- **Trạng thái push lúc kết thúc phiên audit: BỊ CHẶN bởi môi trường** — plugin GitHub của phiên làm việc mất kết nối (mọi lệnh API thất bại, đã thử lại nhiều lần), sandbox không có credential git/ssh. Các commit đã sẵn sàng đẩy bằng: `git push origin feat/ui-ux-2.0` (không có rebase/force — an toàn). Bằng chứng verify cuối: `bun run lint` / `typecheck` sạch, `bun test` 147/8 (baseline), `bun run build` + standalone PASS (mục 9).

**Kết luận cuối: READY WITH KNOWN LIMITATIONS** — mọi P0/P1 đã được sửa và chứng minh bằng thao tác thật; các giới hạn còn lại là môi trường dev-sandbox hoặc tối ưu máy chủ đã có từ trước, được liệt kê minh bạch ở mục 7.
