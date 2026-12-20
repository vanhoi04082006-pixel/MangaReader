#!/usr/bin/env bun
// =============================================================
// Trien khai Worker cache media len Cloudflare (khong can wrangler).
//
// Dung:
//   bun run scripts/deploy-media-worker.mjs
//
// Can env (doc tu .env):
//   CLOUDFLARE_API_TOKEN  — token co quyen Workers Scripts:Edit
//   R2_ACCOUNT_ID         — account id cua Cloudflare
//
// Sau khi deploy, worker chay tai:
//   https://media-cache.<workers-subdomain>.workers.dev
// Dat URL do vao MEDIA_CACHE_BASE de app dung cache cho anh.
// =============================================================

import { readFileSync } from "node:fs";

const TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const ACCOUNT = process.env.R2_ACCOUNT_ID;
const SCRIPT_NAME = process.env.MEDIA_WORKER_NAME ?? "media-cache";
if (!TOKEN || !ACCOUNT) {
  console.error("Thieu CLOUDFLARE_API_TOKEN hoac R2_ACCOUNT_ID trong .env");
  process.exit(2);
}

const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}`;
const headers = { Authorization: `Bearer ${TOKEN}` };

async function api(path, init = {}) {
  const res = await fetch(`${API}${path}`, { headers, ...init });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    throw new Error(`Cloudflare API ${path} loi ${res.status}: ${JSON.stringify(json.errors ?? json).slice(0, 400)}`);
  }
  return json.result;
}

// 1) Upload worker module
const source = readFileSync("workers/media-cache/worker.js", "utf8");
const metadata = { main_module: "worker.js", compatibility_date: "2026-12-20" };
const form = new FormData();
form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
form.append("worker.js", new Blob([source], { type: "application/javascript+module" }), "worker.js");
await api(`/workers/scripts/${SCRIPT_NAME}`, { method: "PUT", body: form });
console.log(`Da upload worker "${SCRIPT_NAME}".`);

// 2) Bat route workers.dev
try {
  await api(`/workers/scripts/${SCRIPT_NAME}/subdomain`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: true, previews_enabled: false }),
  });
  console.log("Da bat route workers.dev.");
} catch (e) {
  console.log(`Khong bat duoc workers.dev (co the can bat trong dashboard): ${e.message.slice(0, 200)}`);
}

const { subdomain } = await api("/workers/subdomain");
console.log(`URL worker: https://${SCRIPT_NAME}.${subdomain}.workers.dev`);
console.log(`Dat MEDIA_CACHE_BASE=https://${SCRIPT_NAME}.${subdomain}.workers.dev`);
