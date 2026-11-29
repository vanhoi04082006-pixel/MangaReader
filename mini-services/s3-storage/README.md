# s3-storage — S3-compatible storage (s3rver) cho dev local

Thay thế **Cloudflare R2** khi phát triển MangaReader offline trong sandbox.
KHÔNG dùng cho production.

## Chạy

```bash
cd mini-services/s3-storage
bun install
bun run dev        # bun index.ts — port 9000
```

> KHÔNG dùng `bun --hot` cho service này: s3rver giữ port bằng internals riêng,
> khi hot-reload module process cũ không nhả port kịp → service chết ngầm
> (đã tái hiện khi sửa file index.ts trong lúc dev).

## Cung cấp

- Bucket `manga-storage` được tạo sẵn khi khởi động, **CORS cho `localhost:3000`**
  (presigned PUT từ trình duyệt hoạt động như với R2 thật).
- AWS **SigV4** đầy đủ — presigned URL (PUT/GET) giống hệt R2.
- Data nằm tại `data/` — **đã gitignore**.

## Credentials (chỉ local)

s3rver không xác thực credential — dùng cặp bất kỳ; `.env` local đang đặt `S3RVER/S3RVER`:

- Access key: `S3RVER` · Secret key: `S3RVER`
- Endpoint: `http://localhost:9000` — tương ứng `.env`:
  `R2_ENDPOINT=http://localhost:9000`,
  `R2_ACCESS_KEY_ID=S3RVER`, `R2_SECRET_ACCESS_KEY=S3RVER`.

## Dùng chung

Chạy kèm `mini-services/pgrst-shim` rồi seed demo:

```bash
bun run scripts/seed-local-demo.ts        # từ gốc repo (thêm --force để seed lại)
```
