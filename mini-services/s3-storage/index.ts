// =============================================================
// Local S3-compatible storage (s3rver) — stand-in cho Cloudflare R2
// khi phát triển MangaReader trong sandbox.
//
// - Port 9000, credentials: local-access-key / local-secret-key
// - Bucket `manga-storage` được tạo sẵn + CORS cho localhost:3000
// - Hỗ trợ AWS SigV4 (presigned PUT/GET) — đúng như R2 thật.
// =============================================================

import S3rver from "s3rver";
import { mkdirSync } from "node:fs";

const PORT = 9000;
const DIRECTORY = new URL("./data", import.meta.url).pathname;

mkdirSync(DIRECTORY, { recursive: true });

const server = new S3rver({
  port: PORT,
  // Chỉ lắng nghe loopback — service dev nội bộ, không expose ra ngoài
  address: "127.0.0.1",
  directory: DIRECTORY,
  resetOnClose: false,
  configureBuckets: [
    {
      name: "manga-storage",
      configs: [
        `<?xml version="1.0" encoding="UTF-8"?>
<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <CORSRule>
    <AllowedOrigin>*</AllowedOrigin>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>POST</AllowedMethod>
    <AllowedMethod>DELETE</AllowedMethod>
    <AllowedHeader>*</AllowedHeader>
    <ExposeHeader>ETag</ExposeHeader>
    <MaxAgeSeconds>3000</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>`,
      ],
    },
  ],
});

server.run((err: unknown) => {
  if (err) {
    console.error("[s3-storage] Failed to start:", err);
    process.exit(1);
  }
  console.log(`[s3-storage] S3rver listening on http://localhost:${PORT} (bucket: manga-storage)`);
});
