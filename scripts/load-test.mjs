#!/usr/bin/env bun
// =============================================================
// Load test nhe cho cac endpoint doc nong (khong ghi du lieu).
// Dang nhap bang magic-link admin (khong dung rate-limit cua /api/auth/login),
// ban N request dong thoi tren nhieu endpoint va bao cao p50/p95/p99.
//
// Dung:
//   bun run scripts/load-test.mjs [BASE_URL] [CONCURRENCY] [ROUNDS]
// Vi du: bun run scripts/load-test.mjs https://mangareader-chi.vercel.app 50 4
//
// Can bien moi truong Supabase nhu app (.env): NEXT_PUBLIC_SUPABASE_URL,
// NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_SECRET_KEY, ADMIN_EMAIL.
// =============================================================

import { createClient } from "@supabase/supabase-js";

const BASE = process.argv[2] ?? process.env.LOAD_TEST_BASE ?? "https://mangareader-chi.vercel.app";
const CONCURRENCY = Math.max(1, Number(process.argv[3] ?? 50));
const ROUNDS = Math.max(1, Number(process.argv[4] ?? 4));

function requireEnv(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Thieu bien moi truong ${name} (doc tu .env nhu app).`);
    process.exit(2);
  }
  return v;
}

async function adminToken() {
  const admin = createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_SECRET_KEY"), {
    auth: { persistSession: false },
  });
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: requireEnv("ADMIN_EMAIL") });
  if (error) throw error;
  const anon = createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false },
  });
  const { data: v, error: vErr } = await anon.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" });
  if (vErr) throw vErr;
  return v.session.access_token;
}

function pct(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const token = await adminToken();
const H = { Authorization: `Bearer ${token}` };
const get = async (path) => {
  const res = await fetch(`${BASE}${path}`, { headers: H });
  return res;
};

// Lay id that de test cac trang chi tiet
const mangasRes = await get("/api/mangas?page=1&pageSize=1");
const mangaId = (await mangasRes.json().catch(() => ({})))?.items?.[0]?.id ?? null;
const chaptersRes = mangaId ? await get(`/api/mangas/${mangaId}/chapters?page=1&pageSize=1`) : null;
const chapterId = chaptersRes ? (await chaptersRes.json().catch(() => ({})))?.items?.[0]?.id ?? null : null;
const seriesRes = await get("/api/video/series?page=1&pageSize=1");
const seriesId = (await seriesRes.json().catch(() => ({})))?.items?.[0]?.id ?? null;
const epsRes = seriesId ? await get(`/api/video/series/${seriesId}/episodes`) : null;
const episodeId = epsRes ? (await epsRes.json().catch(() => ({})))?.items?.find((e) => e.processingStatus === "READY")?.id ?? null : null;

const endpoints = [
  ["dashboard", "/api/dashboard"],
  ["mangas list", "/api/mangas?page=1&pageSize=12"],
  ["manga detail", mangaId ? `/api/mangas/${mangaId}` : null],
  ["chapter list", mangaId ? `/api/mangas/${mangaId}/chapters?page=1&pageSize=20` : null],
  ["reader payload", chapterId ? `/api/chapters/${chapterId}/reader` : null],
  ["video list", "/api/video/series?page=1&pageSize=12"],
  ["video detail", seriesId ? `/api/video/series/${seriesId}` : null],
  ["playback", episodeId ? `/api/video/episodes/${episodeId}/playback` : null],
  ["notifications", "/api/notifications"],
].filter(([, p]) => p);

console.log(`Load test ${BASE} — concurrency=${CONCURRENCY} rounds=${ROUNDS} endpoints=${endpoints.length}`);

const samples = new Map(endpoints.map(([name]) => [name, []]));
const errors = new Map(endpoints.map(([name]) => [name, 0]));

async function hit([name, path]) {
  const t0 = performance.now();
  try {
    const res = await fetch(`${BASE}${path}`, { headers: H });
    await res.arrayBuffer();
    const ms = performance.now() - t0;
    samples.get(name).push(ms);
    if (!res.ok) errors.set(name, errors.get(name) + 1);
  } catch {
    samples.get(name).push(performance.now() - t0);
    errors.set(name, errors.get(name) + 1);
  }
}

const t0 = performance.now();
for (let round = 1; round <= ROUNDS; round++) {
  const jobs = [];
  for (let i = 0; i < CONCURRENCY; i++) jobs.push(hit(endpoints[i % endpoints.length]));
  await Promise.all(jobs);
  console.log(`  round ${round}/${ROUNDS} xong (${((performance.now() - t0) / 1000).toFixed(1)}s)`);
}
const totalSec = (performance.now() - t0) / 1000;

console.log(`\nTong ${CONCURRENCY * ROUNDS} request trong ${totalSec.toFixed(1)}s (~${((CONCURRENCY * ROUNDS) / totalSec).toFixed(1)} req/s)\n`);
console.log("endpoint        n     p50     p95     p99     max   loi");
for (const [name] of endpoints) {
  const s = samples.get(name).slice().sort((a, b) => a - b);
  const fmt = (x) => `${Math.round(x)}ms`.padStart(7);
  console.log(
    `${name.padEnd(14)} ${String(s.length).padStart(3)} ${fmt(pct(s, 50))} ${fmt(pct(s, 95))} ${fmt(pct(s, 99))} ${fmt(s[s.length - 1] ?? 0)} ${String(errors.get(name)).padStart(4)}`
  );
}
