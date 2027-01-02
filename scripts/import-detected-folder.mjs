// Import hang loat tu thu muc da phat hien len production qua API that.
// Chay lai an toan: bo qua truyen da co (check trung theo ten chuan hoa).
// Phan bo kho: bo 1-2 mac dinh (R2 dau), bo 3 -> B2, bo 4 -> R2 kho3, bo 5 -> R2 kho4, bo 6 mac dinh.
import { readdirSync, statSync, readFileSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

// Nap .env cua repo bang co che goc cua Node (Node khong tu nap nhu Bun)
try {
  process.loadEnvFile(join(dirname(fileURLToPath(import.meta.url)), "..", ".env"));
} catch (e) {
  console.log("loadEnvFile loi:", String(e?.message ?? e).slice(0, 120));
}
console.log(
  "ENV len:",
  "URL=" + (process.env.NEXT_PUBLIC_SUPABASE_URL?.length ?? 0),
  "SVC=" + (process.env.SUPABASE_SERVICE_SECRET_KEY?.length ?? 0),
  "PUB=" + (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.length ?? 0),
  "ADMIN_EMAIL=" + (process.env.ADMIN_EMAIL?.length ?? 0)
);

const PROD = "https://mangareader-chi.vercel.app";
const PARENT = "E:\\Dự Án C#\\tai-truyen-tranh";
const IMG = /\.(jpe?g|png|webp|avif|gif)$/i;
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif" };
const CONCURRENCY = 3;

function naturalCompare(a, b) {
  const pa = String(a).split(/(\d+)/), pb = String(b).split(/(\d+)/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "", y = pb[i] ?? "";
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d;
    } else if (x !== y) return x.localeCompare(y);
  }
  return 0;
}
function normKey(s) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/\s+/g, " ").trim().toLowerCase();
}
function stripDiacritics(s) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
}
function parseInfo(text) {
  const raw = {};
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const k = normKey(line.slice(0, idx));
    if (k) raw[k] = line.slice(idx + 1).trim();
  }
  return {
    title: raw["ten"] ?? raw["name"],
    alternativeTitles: raw["ten khac"] ?? raw["alt"] ?? raw["alternative"],
    genres: raw["the loai"] ?? raw["genre"] ?? raw["genres"] ?? raw["categories"],
    author: raw["tac gia"] ?? raw["author"] ?? raw["artist"],
    status: raw["tinh trang"] ?? raw["status"],
    description: raw["mo ta"] ?? raw["description"],
    sourceUrl: raw["nguon"] ?? raw["nguon goc"] ?? raw["source"] ?? raw["source url"] ?? raw["link"],
  };
}
function mapStatus(s) {
  const t = (s ?? "").toLowerCase();
  if (!t) return "ONGOING";
  if (t.includes("hoàn thành") || t.includes("hoan thanh") || t.includes("full") || t.includes("complete")) return "COMPLETED";
  if (t.includes("tạm dừng") || t.includes("tam dung") || t.includes("hiatus") || t.includes("tạm ngưng") || t.includes("tam ngung")) return "HIATUS";
  if (t.includes("ngừng") || t.includes("ngung") || t.includes("drop")) return "DROPPED";
  return "ONGOING";
}
function parseGenres(raw) {
  const seen = new Set(), out = [];
  for (const g of (raw ?? "").split(/[,;]/)) {
    const name = g.trim().slice(0, 60).trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
    if (out.length >= 20) break;
  }
  return out;
}
function parseChapterNumber(name) {
  const t = name.trim();
  const wp = t.match(/(?:ch(?:apter|uong|ương)?\.?\s*|vol\.?\s*\d+\s*c\.?\s*|\bc\.?\s*)(\d+(?:\.\d+)?)/i);
  if (wp) return wp[1];
  const p = t.match(/(\d+(?:\.\d+)?)/);
  if (p) return p[1];
  return t.slice(0, 50) || "?";
}
function assignNumbers(names) {
  const used = new Set();
  return names.map((n, i) => {
    const base = (parseChapterNumber(n) || String(i + 1)).slice(0, 50);
    if (!used.has(base)) { used.add(base); return base; }
    let k = 2, u = `${base.slice(0, 47)}-${k}`;
    while (used.has(u)) { k++; u = `${base.slice(0, 50 - String(k).length - 1)}-${k}`; }
    used.add(u);
    return u;
  });
}

async function mintToken() {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_SECRET_KEY, { auth: { persistSession: false } });
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: process.env.ADMIN_EMAIL });
  if (error || !data?.properties?.hashed_token) throw new Error(`generateLink: ${error?.message}`);
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const v = await anon.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" });
  if (!v.data.session?.access_token) throw new Error(`verifyOtp: ${v.error?.message}`);
  return v.data.session.access_token;
}

async function main() {
  const ROOT = process.argv[2] ?? (() => {
    const rootName = readdirSync(PARENT, { withFileTypes: true }).find((d) => d.isDirectory() && d.name.startsWith("truy"))?.name;
    if (!rootName) throw new Error("Khong tim thay thu muc truyen");
    return join(PARENT, rootName);
  })();
  console.log("ROOT:", ROOT);

  const token = await mintToken();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  async function api(method, path, body) {
    const res = await fetch(`${PROD}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  }

  // Ma provider theo priority de phan bo
  const provRes = await api("GET", "/api/storage/providers");
  const provs = provRes.json?.providers ?? [];
  const byPrio = (n) => provs.find((p) => p.priority === n)?.code;
  const assignments = [null, null, byPrio(2), byPrio(3), byPrio(4), null];
  console.log("Phan bo theo thu tu bo:", assignments.map((a) => a ?? "(mac dinh)").join(" | "));

  async function putWithRetry(url, filePath, mime) {
    const body = readFileSync(filePath);
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(url, { method: "PUT", headers: { "Content-Type": mime }, body });
        if (res.ok) return true;
        console.log(`  PUT HTTP ${res.status} (lan ${attempt}) ${filePath.split("\\").pop()}`);
      } catch (e) {
        console.log(`  PUT loi mang lan ${attempt}: ${String(e?.message ?? e).slice(0, 120)}`);
      }
      await new Promise((r) => setTimeout(r, 800));
    }
    return false;
  }

  async function uploadPresigned(presignJson, filePath, mime) {
    return putWithRetry(presignJson.uploadUrl, filePath, mime);
  }

  const mangaDirs = readdirSync(ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .sort((a, b) => naturalCompare(a.name, b.name));

  const results = [];
  for (let mi = 0; mi < mangaDirs.length; mi++) {
    const dirName = mangaDirs[mi].name;
    const mdir = join(ROOT, dirName);
    const manualCode = assignments[mi];
    console.log(`\n=== [${mi + 1}/${mangaDirs.length}] ${dirName} (kho: ${manualCode ?? "mac dinh"}) ===`);
    try {
      const entries = readdirSync(mdir, { withFileTypes: true });
      const infoEntry = entries.find((e) => e.isFile() && /^info\.txt$/i.test(e.name));
      const fields = infoEntry ? parseInfo(readFileSync(join(mdir, infoEntry.name), "utf8")) : {};
      const title = (fields.title?.trim() || dirName).slice(0, 300);

      // Chong trung / resume: tim theo ten (search) roi so khop chuan hoa
      const search = await api("GET", `/api/mangas?search=${encodeURIComponent(title.split(/\s+/).slice(0, 3).join(" "))}&page=1&pageSize=10`);
      const dupes = (search.json?.items ?? []).filter((m) => stripDiacritics(m.title) === stripDiacritics(title));
      let mangaId = null;
      let existingCover = null;
      const existingChapters = new Set();
      if (dupes.length > 0) {
        mangaId = dupes[0].id;
        existingCover = dupes[0].coverImageKey ?? null;
        const chs = await api("GET", `/api/mangas/${mangaId}/chapters?page=1&pageSize=100&sort=asc`);
        for (const c of chs.json?.items ?? []) existingChapters.add(String(c.chapterNumber));
        console.log(`  RESUME (da ton tai): ${dupes[0].title} id=${mangaId} cover=${existingCover ? "co" : "chua"} chaptersDaCo=${existingChapters.size}`);
      } else {
        const created = await api("POST", "/api/mangas", {
          title,
          alternativeTitles: fields.alternativeTitles?.trim().slice(0, 1000) || null,
          description: fields.description?.trim().slice(0, 8000) || null,
          author: fields.author?.trim().slice(0, 200) || null,
          status: mapStatus(fields.status),
          genres: parseGenres(fields.genres),
          sourceUrl: fields.sourceUrl?.trim().slice(0, 500) || null,
        });
        mangaId = created.json?.id;
        if (!mangaId) throw new Error(`Tao manga fail HTTP ${created.status}: ${created.text.slice(0, 200)}`);
        console.log(`  Tao manga OK id=${mangaId}`);
      }

      // Cover
      const coverEntry = entries.find((e) => e.isFile() && /^(cover|bia|banner|thumbnail|thumb)(?:[\s_-]?\d*)?\.(jpe?g|png|webp|avif|gif)$/i.test(e.name))
        ?? entries.filter((e) => e.isFile() && IMG.test(e.name)).sort((a, b) => naturalCompare(a.name, b.name))[0];
      if (coverEntry && existingCover) {
        console.log("  Cover: SKIP (da co)");
      } else if (coverEntry) {
        const cpath = join(mdir, coverEntry.name);
        const csize = statSync(cpath).size;
        const cmime = MIME[extname(coverEntry.name).toLowerCase()] ?? "image/jpeg";
        const presign = await api("POST", "/api/uploads/presign", {
          kind: "COVER", mangaId, fileName: coverEntry.name, mimeType: cmime, fileSize: csize,
          ...(manualCode ? { storageProviderId: manualCode } : {}),
        });
        if (presign.status !== 200) throw new Error(`Presign cover fail ${presign.status}`);
        const putOk = await uploadPresigned(presign.json, cpath, cmime);
        if (!putOk) throw new Error("PUT cover fail");
        const fin = await api("POST", `/api/mangas/${mangaId}/cover`, {
          mangaId, objectKey: presign.json.objectKey, fileName: coverEntry.name, mimeType: cmime, fileSize: csize,
        });
        console.log(`  Cover: ${fin.status === 200 ? "OK" : `FAIL ${fin.status} ${fin.text.slice(0, 160)}`} (kho=${presign.json.storageProviderCode})`);
      }

      // Chapters
      const chapterDirs = entries.filter((e) => e.isDirectory()).sort((a, b) => naturalCompare(a.name, b.name));
      const numbers = assignNumbers(chapterDirs.map((d) => d.name));
      let mangaPages = 0, mangaFail = 0;
      const firstChapter = { id: null, firstPageSize: 0, firstObjectKey: null };
      for (let ci = 0; ci < chapterDirs.length; ci++) {
        if (existingChapters.has(String(numbers[ci]))) {
          console.log(`  Chuong ${numbers[ci]}: SKIP (da import)`);
          continue;
        }
        const cdir = join(mdir, chapterDirs[ci].name);
        const files = readdirSync(cdir, { withFileTypes: true })
          .filter((e) => e.isFile() && IMG.test(e.name))
          .sort((a, b) => naturalCompare(a.name, b.name));
        if (files.length === 0) continue;
        const chRes = await api("POST", `/api/mangas/${mangaId}/chapters`, { chapterNumber: numbers[ci] });
        const chapterId = chRes.json?.id;
        if (!chapterId) throw new Error(`Tao chapter ${chapterDirs[ci].name} fail ${chRes.status}`);
        if (!firstChapter.id) firstChapter.id = chapterId;

        let chPages = 0, chFail = 0;
        for (let off = 0; off < files.length; off += 100) {
          const slice = files.slice(off, off + 100);
          const items = slice.map((f, i) => {
            const fp = join(cdir, f.name);
            return { fileName: f.name, mimeType: MIME[extname(f.name).toLowerCase()] ?? "image/jpeg", fileSize: statSync(fp).size, pageNumber: off + i + 1, _path: fp };
          });
          const batch = await api("POST", "/api/uploads/presign-batch", {
            mangaId, chapterId,
            items: items.map(({ fileName, mimeType, fileSize, pageNumber }) => ({ fileName, mimeType, fileSize, pageNumber })),
            ...(manualCode ? { storageProviderId: manualCode } : {}),
          });
          if (batch.status !== 200) throw new Error(`Presign batch fail ${batch.status}: ${batch.text.slice(0, 200)}`);
          const presigned = batch.json.items;
          // PUT song song CONCURRENCY
          let cursor = 0;
          const workers = Array.from({ length: Math.min(CONCURRENCY, presigned.length) }, async () => {
            while (cursor < presigned.length) {
              const idx = cursor++;
              const it = items[idx];
              const ok = await putWithRetry(presigned[idx].uploadUrl, it._path, it.mimeType);
              if (ok) chPages += 1; else chFail += 1;
            }
          });
          await Promise.all(workers);
          if (!firstChapter.firstObjectKey && presigned[0]) {
            firstChapter.firstObjectKey = presigned[0].objectKey;
            firstChapter.firstPageSize = items[0].fileSize;
          }
          const fin = await api("POST", `/api/chapters/${chapterId}/pages`, {
            pages: presigned.map((p, i) => ({
              objectKey: p.objectKey, pageNumber: items[i].pageNumber, fileName: items[i].fileName,
              mimeType: items[i].mimeType, fileSize: items[i].fileSize,
            })),
          });
          if (fin.status !== 200 && fin.status !== 201) throw new Error(`Finalize chapter ${chapterDirs[ci].name} fail ${fin.status}: ${fin.text.slice(0, 200)}`);
        }
        mangaPages += chPages; mangaFail += chFail;
        console.log(`  Chuong ${numbers[ci]}: ${chPages}/${files.length} trang OK${chFail ? `, FAIL ${chFail}` : ""}`);
      }
      results.push({ title, mangaId, status: mangaFail ? "DONE_WITH_ERRORS" : "DONE", pages: mangaPages, fail: mangaFail, firstChapterId: firstChapter.id, firstPageSize: firstChapter.firstPageSize, manualCode });
    } catch (e) {
      console.log(`  LOI: ${e instanceof Error ? e.message : e}`);
      results.push({ title: dirName, status: "ERROR", error: String(e?.message ?? e) });
    }
  }

  console.log("\n=== KET QUA IMPORT ===");
  for (const r of results) console.log(JSON.stringify(r));

  // Kiem tra phan bo kho + test-connection tung kho + doc thu 1 trang cua cac bo thuoc kho 2/3/4
  const after = await api("GET", "/api/storage/providers");
  console.log("PROVIDERS SAU IMPORT:");
  for (const p of after.json?.providers ?? []) {
    console.log(`- ${p.code} prio=${p.priority} used=${p.usedBytes} objects=${p.objectCount} status=${p.status}`);
  }
  for (const p of after.json?.providers ?? []) {
    const t = await api("POST", `/api/storage/providers/${p.id}/test-connection`, {});
    console.log(`TEST-CONNECTION ${p.code}: HTTP ${t.status} ok=${t.json?.ok}`);
  }
  for (const r of results.filter((x) => x.firstChapterId && x.manualCode)) {
    const reader = await api("GET", `/api/chapters/${r.firstChapterId}/reader`);
    const url = reader.json?.pages?.[0]?.url;
    if (!url) { console.log(`READ ${r.title}: khong co URL`); continue; }
    const resp = await fetch(url);
    const buf = Buffer.from(await resp.arrayBuffer());
    console.log(`READ ${r.title} (kho chi dinh ${r.manualCode}): HTTP ${resp.status} bytes=${buf.length} expected=${r.firstPageSize} match=${buf.length === r.firstPageSize}`);
  }
}

main().catch((e) => {
  console.error("FAIL:", e instanceof Error ? e.message : e);
  process.exit(1);
});
