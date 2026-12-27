#!/usr/bin/env node
// =============================================================
// Tai anime bang hzdl roi dua len MangaReader (tu dong, chay lai an toan).
//
// Dung:  node scripts/hzdl-to-mangareader.mjs
//
// LUOT 1 — khai thac file da co tren dia (khong tai them):
//   Voi tung bo theo THU TU trong library.json cua hzdl, bo qua tap da co tren web,
//   dua len tung tap con thieu, kiem tra phat duoc roi XOA FILE do (chi file da len).
// LUOT 2 — tai them bang hzdl nhung tap con thieu (goi hzdl tung tap mot, co nghi
//   giua cac tap de khong bi site chan), roi dua len nhu luot 1.
// Dung khi tong kho chi con <= 5GB hoac khong con cho cho video.
//
// Can .env cua repo (Supabase + ADMIN_EMAIL), yt-dlp, ffmpeg, Chrome/Edge.
// =============================================================

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const here = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(here, "..", ".env")); } catch {}

const HZDL_ROOT = process.env.HZDL_ROOT || "E:\\Projects\\hzdl";
const HZDL_API = process.env.HZDL_API || "http://127.0.0.1:5178";
const LIB_FILE = path.join(HZDL_ROOT, "library.json");
const PROD = "https://mangareader-chi.vercel.app";
const STOP_AT_FREE_BYTES = 5 * 1024 * 1024 * 1024; // "kho chi con 5GB"
const MIN_VIDEO_FREE_TO_START = 250 * 1024 * 1024;  // du cho it nhat 1 tap nho
const EPISODE_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const PAUSE_BETWEEN_DOWNLOADS_MS = 15000;
const SUMMARY_FILE = path.join(os.tmpdir(), "opencode", "hzdl-to-mangareader-summary.json");
const hcore = await import("file:///" + HZDL_ROOT.replace(/\\/g, "/") + "/core.mjs");

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const gb = (b) => (Number(b) / 1073741824).toFixed(2) + "GB";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- hzdl backend ----------
async function hzdl(method, apiPath, body) {
  const res = await fetch(HZDL_API + apiPath, {
    method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, json };
}
async function ensureBackend() {
  try { const h = await hzdl("GET", "/api/health"); if (h.status === 200) return; } catch {}
  log("Khoi dong server hzdl...");
  const child = spawn(process.execPath, ["server.mjs"], { cwd: HZDL_ROOT, detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    try { const h = await hzdl("GET", "/api/health"); if (h.status === 200) return; } catch {}
  }
  throw new Error("khong khoi dong duoc server hzdl");
}
const getState = async () => (await hzdl("GET", "/api/state")).json;

// Tai 1 tap bang hzdl (han che tai dong thoi de khong bi site chan). Tra ve true neu co file.
async function downloadEpisode(s, num) {
  const before = new Set((await getState()).jobs.map((j) => j.id));
  await hzdl("POST", "/api/download-missing", { seriesId: s.id, nums: [num] });
  const startedAt = Date.now();
  while (Date.now() - startedAt < EPISODE_DOWNLOAD_TIMEOUT_MS) {
    await sleep(8000);
    const st = await getState();
    const jobs = st.jobs.filter((j) => !before.has(j.id));
    const active = jobs.filter((j) => ["queued", "resolving", "downloading"].includes(j.status));
    if (jobs.length > 0 && active.length === 0) {
      const done = jobs.some((j) => j.status === "done");
      if (!done) log(`    tap ${num}: hzdl bao loi — ${(jobs.find((j) => j.status !== "done")?.log ?? []).slice(-1)[0]?.slice(0, 110) ?? "khong ro"}`);
      return done;
    }
    if (jobs.length === 0 && Date.now() - startedAt > 30000) return false; // hzdl khong xep hang (khong con link / da co san)
  }
  log(`    tap ${num}: het thoi cho tai`);
  return false;
}

// ---------- MangaReader ----------
async function adminHeaders() {
  const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_SECRET_KEY, { auth: { persistSession: false } });
  const { data, error } = await svc.auth.admin.generateLink({ type: "magiclink", email: process.env.ADMIN_EMAIL });
  if (error) throw error;
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const v = await anon.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" });
  if (v.error) throw v.error;
  return { Authorization: "Bearer " + v.data.session.access_token, "Content-Type": "application/json" };
}
const api = async (headers, method, apiPath, body) => {
  const res = await fetch(PROD + apiPath, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120000) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
};

const normTitle = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
async function webSeriesIndex(headers) {
  const map = new Map();
  for (let page = 1; page <= 20; page++) {
    const r = await api(headers, "GET", `/api/video/series?all=1&page=${page}&pageSize=60`);
    if (r.status !== 200) throw new Error("khong tai duoc danh sach phim: " + r.status + " " + JSON.stringify(r.json).slice(0, 120));
    for (const s of r.json.items ?? []) map.set(normTitle(s.title), s);
    if (page >= (r.json.totalPages ?? 1)) break;
  }
  return map;
}
// GET /api/storage/providers tra ve { providers: [<dto phang>], summary }
async function storageInfo(headers) {
  const r = await api(headers, "GET", "/api/storage/providers");
  if (r.status !== 200) throw new Error("khong tai duoc thong tin kho: " + r.status);
  let videoFree = 0;
  for (const p of r.json.providers ?? []) {
    if (!p.enabled || p.readOnly || !["video", "mixed"].includes(p.mediaPurpose) || p.healthStatus === "error") continue;
    videoFree += Number(p.availableBytes ?? 0);
  }
  return { totalFree: r.json.summary?.totalAvailableBytes ?? 0, videoFree };
}

// PUT bang curl. dung dung Content-Type da ky trong presign (khong tu dat Content-Length).
// Tra ve { ok, status, body } de goi goi biet ro ly do khi that bai (vd 403).
function curlPut(url, filePath, mime) {
  const size = fs.statSync(filePath).size;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = spawnSync("curl.exe", ["-sS", "--fail", "-o", "-", "-w", "\nMR_HTTP %{http_code}", "-X", "PUT", "-H", "Content-Type: " + mime, "--upload-file", filePath, url], { encoding: "utf8", timeout: 30 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
    const code = Number((r.stdout || "").match(/MR_HTTP (\d{3})/)?.[1] ?? 0);
    if (r.status === 0 && code >= 200 && code < 300) return { ok: true, status: code, body: "" };
    const body = String(r.stdout || "").replace(/\s+/g, " ").replace(/MR_HTTP \d{3}/, "").slice(0, 260);
    log(`    PUT loi lan ${attempt} (HTTP ${code || "?"}, ${gb(size)}): ${body || String(r.stderr || "").trim().slice(0, 160)}`);
    if (code === 403 || code === 400) return { ok: false, status: code, body }; // ky/mat khong doi theo lan thu
  }
  return { ok: false, status: 0, body: "" };
}
async function presignUpload(headers, kind, seriesId, episodeId, fileName, mime, filePath) {
  const size = fs.statSync(filePath).size;
  const r = await api(headers, "POST", "/api/uploads/presign", { kind, mangaId: seriesId, videoSeriesId: seriesId, videoEpisodeId: episodeId, fileName, mimeType: mime, fileSize: size });
  if (r.status !== 200 || !r.json.uploadUrl) throw Object.assign(new Error("presign that bai " + r.status + " " + JSON.stringify(r.json).slice(0, 160)), { code: r.json.code });
  const host = new URL(r.json.uploadUrl).hostname.slice(0, 10);
  const put = curlPut(r.json.uploadUrl, filePath, mime);
  if (!put.ok) throw Object.assign(new Error(`PUT that bai ${fileName} (HTTP ${put.status} kho ${host})`), { putStatus: put.status });
  return { key: r.json.objectKey, size, host };
}

const tmpName = (ext) => path.join(os.tmpdir(), "opencode", "hzdl-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7) + ext);
function localPoster(videoPath) {
  const jpg = videoPath.replace(/\.mp4$/i, ".jpg");
  if (fs.existsSync(jpg) && fs.statSync(jpg).size > 2000) return { file: jpg, mime: "image/jpeg", owned: false };
  return null;
}
async function fetchPoster(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, { headers: { "user-agent": hcore.UA, referer: "https://hentaiz2.com/" }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") || "").split(";")[0].trim();
    const mime = { "image/jpeg": "image/jpeg", "image/jpg": "image/jpeg", "image/png": "image/png", "image/webp": "image/webp" }[type];
    if (!mime) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 2000) return null;
    const file = tmpName(mime === "image/png" ? ".png" : mime === "image/webp" ? ".webp" : ".jpg");
    fs.writeFileSync(file, buf);
    return { file, mime, owned: true };
  } catch { return null; }
}
function frameThumb(videoPath) {
  const file = tmpName(".jpg");
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", videoPath, "-frames:v", "1", "-q:v", "2", file], { timeout: 120000 });
  if (r.status !== 0 || !fs.existsSync(file)) return null;
  return { file, mime: "image/jpeg", owned: true };
}
async function withTmp(t, fn) {
  try { return await fn(t); } finally { if (t.owned) { try { fs.unlinkSync(t.file); } catch {} } }
}

function decodeEntities(s) {
  return String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\s+/g, " ").trim();
}
async function lookupInfo(pageUrl) {
  const out = { description: null, genres: [], releaseYear: null };
  try {
    const html = await hcore.fetchText(pageUrl);
    const pick = (re) => { const m = html.match(re); return m ? decodeEntities(m[1]) : null; };
    out.description = pick(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i) || pick(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
    const kw = pick(/<meta[^>]*name=["']keywords["'][^>]*content=["']([^"']+)["']/i);
    out.genres = (kw ? kw.split(/[,،]/) : []).map((g) => decodeEntities(g).trim()).filter((g) => g && g.length <= 60).slice(0, 20);
  } catch (e) { log("  khong lay duoc thong tin tu trang goc: " + String(e?.message ?? e).slice(0, 80)); }
  return out;
}

// ---------- tim file tren dia (KHONG phu thuoc thoi diem ghi library.json) ----------
// hzdl dat file tai <o>/<thu muc bo>/<Ten bo> - NN.mp4 (+ anh <Ten bo> - NN.jpg).
const HZDL_ROOTS = ["E:\\Projects\\hzdl\\downloads", "D:\\hzdl\\downloads"];
function scanSeriesFiles(folder) {
  const out = new Map(); // so tap -> { video, poster }
  for (const root of HZDL_ROOTS) {
    const dir = path.join(root, folder);
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const f of names) {
      const m = f.match(/[\s-]+0?(\d{1,3})\.mp4$/i);
      if (!m || /-Frag\d+/i.test(f)) continue;
      const num = Number(m[1]);
      if (out.has(num)) continue;
      const video = path.join(dir, f);
      const posterName = f.replace(/\.mp4$/i, ".jpg");
      out.set(num, { video, poster: names.includes(posterName) ? path.join(dir, posterName) : null });
    }
  }
  return out;
}

// ---------- main ----------
fs.mkdirSync(path.dirname(SUMMARY_FILE), { recursive: true });
await ensureBackend();
const lib = JSON.parse(fs.readFileSync(LIB_FILE, "utf8"));
const summary = { startedAt: new Date().toISOString(), uploaded: {}, skipped: [], failed: [], put403: 0, stoppedReason: null };

let headers = await adminHeaders();
const web = await webSeriesIndex(headers);
let store = await storageInfo(headers);
log(`Kho: tong con trong ${gb(store.totalFree)}, phan cho video con ${gb(store.videoFree)}; thu vien hzdl co ${lib.series.length} bo; web dang co ${web.size} bo`);

const budgetLeft = () => store.totalFree > STOP_AT_FREE_BYTES && store.videoFree >= 250 * 1024 * 1024;
const record = (title, num) => { (summary.uploaded[title] ??= []).push(num); };

async function ensureSeries(s) {
  let existing = web.get(normTitle(s.title));
  if (!existing) {
    const info = await lookupInfo(s.pageUrl);
    const c = await api(headers, "POST", "/api/video/series", { title: s.title, description: info.description, genres: info.genres, releaseYear: info.releaseYear, isPublished: true });
    if (c.status !== 201) throw new Error("tao bo phim that bai: " + c.status + " " + JSON.stringify(c.json).slice(0, 160));
    existing = { id: c.json.id };
    web.set(normTitle(s.title), existing);
    log(`  da tao bo phim (mo ta ${info.description ? info.description.length + " ky tu" : "khong co"}, the loai: ${info.genres.length ? info.genres.slice(0, 5).join(", ") : "khong co"})`);
  }
  return existing;
}

async function ensureCover(s, seriesId, files) {
  const d = await api(headers, "GET", `/api/video/series/${seriesId}`);
  if (d.json.coverUrl) {
    // anh bia ton tai nhung co the la khoa tro toi file khong ton tai (cac bo tao trong lan chay truoc)
    try { const r = await fetch(d.json.coverUrl, { signal: AbortSignal.timeout(20000) }); await r.arrayBuffer(); if (r.status === 200) return; } catch {}
    log("  anh bia hong — tai lai");
  }
  const first = [...files.entries()].sort((a, b) => a[0] - b[0])[0]?.[1];
  const lp = first ? localPoster(first.video) : null;
  let t = lp || (await fetchPoster(s.posterSource?.["1"]?.url)) || (await fetchPoster(await hcore.fetchEpisodePoster(s.pageUrl)));
  if (!t && first) t = frameThumb(first.video);
  if (!t) { log("  canh bao: khong lay duoc anh bia"); return; }
  await withTmp(t, async (t) => {
    const up = await presignUpload(headers, "VIDEO_COVER", seriesId, null, "cover" + path.extname(t.file), t.mime, t.file);
    const f = await api(headers, "POST", `/api/video/series/${seriesId}/cover`, { objectKey: up.key, fileName: "cover" + path.extname(t.file), mimeType: t.mime, fileSize: up.size });
    if (f.status !== 200) log(`  dat anh bia: API tra ${f.status} ${JSON.stringify(f.json).slice(0, 140)}`);
    else log("  da dat anh bia");
  });
}

async function uploadEpisode(s, seriesId, num, f, batchItems) {
  const item = batchItems.get(num);
  if (!item?.episode_id) { log(`  tap ${num}: khong tao duoc item import`); return false; }
  const v = await presignUpload(headers, "VIDEO_STAGING", seriesId, item.episode_id, `${s.title} - ${String(num).padStart(2, "0")}.mp4`, "video/mp4", f.video);
  let thumb = null;
  let t = (f.poster && localPoster(f.video)) || (await fetchPoster(s.posterSource?.[String(num)]?.url)) || frameThumb(f.video);
  if (t) await withTmp(t, async (t) => { thumb = await presignUpload(headers, "EPISODE_THUMBNAIL", seriesId, item.episode_id, "thumb" + path.extname(t.file), t.mime, t.file).catch((e) => { log(`    anh dai dien tap ${num} loi: ${String(e.message).slice(0, 80)}`); return null; }); });
  const fin = await api(headers, "POST", `/api/video/import/items/${item.id}/uploaded`, { stagingObjectKey: v.key, stagingFileSize: v.size, thumbnailObjectKey: thumb?.key ?? null, thumbnailFileSize: thumb?.size ?? null, direct: true });
  if (fin.status !== 200) throw Object.assign(new Error("dang ky tap " + num + " that bai: " + fin.status + " " + JSON.stringify(fin.json).slice(0, 160)), { code: fin.json.code });
  // Kiem tra phat duoc roi moi xoa file local
  const pb = await api(headers, "GET", `/api/video/episodes/${item.episode_id}/playback`);
  let ok = pb.status === 200 && Boolean(pb.json.url);
  if (ok) { const r = await fetch(pb.json.url, { headers: { Range: "bytes=0-1023" }, signal: AbortSignal.timeout(30000) }); await r.arrayBuffer().catch(() => {}); ok = r.status === 206; }
  if (!ok) { log(`  tap ${num}: DA LEN NHUNG CHUA PHAT DUOC (playback ${pb.status}) — giu file local`); return false; }
  for (const p of [f.video, f.poster]) { try { fs.unlinkSync(p); } catch {} }
  log(`  tap ${num}: da dua len va phat duoc (${gb(v.size)}, kho ${v.host}) — da xoa file local`);
  record(s.title, num);
  return true;
}

async function processSeries(s, allowDownload) {
  const existing = web.get(normTitle(s.title));
  const haveOnWeb = new Set(((await (existing ? api(headers, "GET", `/api/video/series/${existing.id}`) : { json: null })).json?.episodes ?? []).map((e) => Number(e.episodeNumber)));
  const allNums = [...new Set([...(s.episodes ?? []).map((e) => Number(e.num)), ...(s.pending ?? []).map((p) => Number(p.num))])].sort((a, b) => a - b);
  const todo = allNums.filter((n) => !haveOnWeb.has(n));
  if (todo.length === 0) return { done: 0, left: 0, reason: "da du tap tren web" };

  const seriesId = (await ensureSeries(s)).id;
  let files = scanSeriesFiles(s.folder);
  let missing = todo.filter((n) => !files.has(n));
  if (missing.length && allowDownload) {
    log(`  tai them ${missing.length} tap: ${missing.join(", ")}`);
    for (const n of missing) {
      if (!budgetLeft()) break;
      await downloadEpisode(s, n);
      await sleep(PAUSE_BETWEEN_DOWNLOADS_MS);
    }
    files = scanSeriesFiles(s.folder);
  }
  missing = todo.filter((n) => !files.has(n));
  const ready = todo.filter((n) => files.has(n));
  if (ready.length === 0) return { done: 0, left: todo.length, reason: missing.length ? "khong tai duoc tap nao" : "" };

  if (ready.length) await ensureCover(s, seriesId, files);
  const batch = await api(headers, "POST", "/api/video/import/batches", { seriesId, items: ready.map((n) => ({ episodeNumber: String(n), seasonNumber: 1 })) });
  if (batch.status !== 201) throw new Error("tao batch import that bai: " + batch.status + " " + JSON.stringify(batch.json).slice(0, 160));
  const batchItems = new Map((batch.json.items ?? []).filter((i) => i.episode_id).map((i) => [Number(i.episode_number), i]));

  let done = 0;
  for (const n of ready) {
    if (!budgetLeft()) break;
    if (await uploadEpisode(s, seriesId, n, files.get(n), batchItems)) done++;
    store = await storageInfo(headers);
  }
  const doneNums = summary.uploaded[s.title] ?? [];
  const left = todo.filter((n) => !doneNums.includes(n)).length;
  const notDownloaded = todo.filter((n) => !files.has(n)).length;
  const reasonLeft = [
    notDownloaded ? `${notDownloaded} tap chua tai duoc` : "",
    left - notDownloaded > 0 ? `${left - notDownloaded} tap van con tren dia chua len duoc` : "",
  ].filter(Boolean).join("; ");
  return { done, left, reasonLeft };
}

outer:
for (const pass of [1, 2]) {
  log(`\n########## LUOT ${pass}: ${pass === 1 ? "dua len file da co tren dia" : "tai them tap con thieu"} ##########`);
  headers = await adminHeaders();
  for (const sRaw of lib.series) {
    if (sRaw.deleted) continue;
    if (!budgetLeft()) { summary.stoppedReason = store.totalFree <= STOP_AT_FREE_BYTES ? "kho chi con " + gb(store.totalFree) + " (<= 5GB)" : "khong con cho cho video (" + gb(store.videoFree) + ")"; break outer; }

    const st = await getState();
    const s = st.series.find((x) => x.id === sRaw.id);
    if (!s) continue;
    const already = summary.uploaded[s.title]?.length ?? 0;
    const have = scanSeriesFiles(s.folder).size;
    if (pass === 1 && have === 0) continue;              // luot 1 chi xu ly bo da co file
    log(`\n=== "${s.title}" (tren dia: ${have} tap) ===`);
    headers = await adminHeaders();
    try {
      const r = await processSeries(s, pass === 2);
      if (r.done > 0) log(`  => da dua len ${r.done} tap` + (r.left > 0 ? `, con ${r.left} tap chua len (${r.reasonLeft || "het cho tai len"})` : ""));
      else log("  => chua dua len tap nao" + (r.reason ? ` (${r.reason})` : "") + (r.reasonLeft ? ` — ${r.reasonLeft}` : ""));
      store = await storageInfo(headers);
      log(`  Kho: tong con trong ${gb(store.totalFree)}, phan cho video con ${gb(store.videoFree)}`);
    } catch (e) {
      const msg = String(e?.message ?? e).slice(0, 320);
      log(`  LOI bo "${s.title}": ${msg}`);
      summary.failed.push({ pass, title: s.title, reason: msg });
      if (e?.code === "quota_exceeded") { summary.stoppedReason = "kho day (quota_exceeded)"; break outer; }
      if (e?.putStatus === 403) { summary.put403++; if (summary.put403 >= 3) { summary.stoppedReason = "PUT bi tu choi 403 lien tiep — dung de xem lai"; break outer; } }
    }
  }
}
if (!summary.stoppedReason) summary.stoppedReason = "da duyet het thu vien";
summary.finishedAt = new Date().toISOString();
fs.writeFileSync(SUMMARY_FILE, JSON.stringify(summary, null, 2));
const eps = Object.values(summary.uploaded).reduce((a, v) => a + v.length, 0);
log(`\n===== XONG: ${Object.keys(summary.uploaded).length} bo / ${eps} tap; loi ${summary.failed.length} bo. Ly do dung: ${summary.stoppedReason}`);
