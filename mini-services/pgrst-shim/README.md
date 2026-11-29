# pgrst-shim — PostgREST-compatible shim (SQLite) cho dev local

Thay thế **Supabase REST (PostgREST)** khi phát triển MangaReader offline trong sandbox.
KHÔNG dùng cho production — chỉ chạy khi cần dev không có Supabase thật.

## Chạy

```bash
cd mini-services/pgrst-shim
bun install
bun run dev        # bun --hot index.ts — port 54321, tự restart khi sửa file
```

## Cung cấp

- `GET/HEAD/POST/PATCH/DELETE /rest/v1/:table` với subset cú pháp PostgREST mà app dùng:
  `select` (kể cả embed `chapters(...)`, `manga_genres!inner(...)`), filter `col=eq.v`,
  `or=(...)`, `order=`, `limit`, `offset`, `on_conflict` (upsert).
- Headers `Prefer` (`count=exact`, `return=representation|minimal`,
  `resolution=merge|ignore-duplicates`), `Accept: vnd.pgrst.object+json` (maybeSingle).
- Lỗi PostgREST quen thuộc: `PGRST116` (0 dòng → maybeSingle), `23505` (unique violation)…

## Dữ liệu

- DB SQLite tại `data/pgrst.db` (WAL) — **đã gitignore**, schema tự tạo khi khởi động
  (`lib/schema.ts` mirror `0001_init.sql` của Supabase).
- Seed demo: từ gốc repo chạy `bun run scripts/seed-local-demo.ts`
  (thêm `--force` để seed lại từ đầu). Script tự từ chối nếu shim/s3rver chưa chạy
  và không bao giờ đụng Supabase/R2 thật.

## Cấu trúc

- `index.ts` — HTTP server + dispatch theo route.
- `lib/engine.ts` — parse select/filter, build WHERE, insert/update/delete.
- `lib/schema.ts` — DDL + seed thể loại + map type/khóa chính/UUID mặc định.
