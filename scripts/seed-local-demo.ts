// =============================================================
// Seed demo data CHO MÔI TRƯỜNG DEV LOCAL (sandbox).
//
// Chạy: bun run scripts/seed-local-demo.ts
//
// Mục đích: tạo dữ liệu truyện demo (cover + chương + trang sinh bằng
// sharp) để kiểm thử UI/UX trên môi trường dev local khi dùng bộ mini
// service: mini-services/pgrst-shim (SQLite PostgREST) + s3rver.
//
// AN TOÀN:
// - CH�I ghi vào DB của shim local (mini-services/pgrst-shim/data/pgrst.db)
//   và bucket s3rver local (http://localhost:9000) — script TỪ CHỐI chạy
//   nếu không tìm thấy shim DB hoặc s3rver không phản hồi.
// - KHÔNG BAO GIÜ ghi vào Supabase/R2 thật (không đọc env production).
// - TỪ CHỐI nếu DB đã có truyện (tránh nhân đôi) trừ khi --force (xóa sạch).
// =============================================================

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dir, "..");
const SHIM_DB = path.join(ROOT, "mini-services", "pgrst-shim", "data", "pgrst.db");
const S3_ENDPOINT = process.env.SEED_S3_ENDPOINT ?? "http://localhost:9000";
const S3_BUCKET = process.env.SEED_S3_BUCKET ?? "manga-storage";

const FORCE = process.argv.includes("--force");

// ---------------- Demo catalog ----------------

interface DemoManga {
  title: string;
  alt?: string;
  author: string;
  status: "ONGOING" | "COMPLETED" | "HIATUS" | "DROPPED";
  genres: string[];
  description: string;
  year?: number;
  hue: number; // màu bìa
  chapters: number;
  favorite?: boolean;
  readProgress?: { chapter: number; page: number }; // đọc tới đâu
}

const DEMO: DemoManga[] = [
  {
    title: "Solo Leveling",
    alt: "Na Honjaman Level Up",
    author: "Chugong",
    status: "ONGOING",
    genres: ["Action", "Fantasy", "Webtoon"],
    description:
      "Sung Jinwoo — thợ săn yếu nhất nhân loại — bất ngờ nhận được quyền năng bí ẩn của Hệ thống. Từ đáy abyss, cậu ta được duy nhất một người... leveling up.",
    year: 2018,
    hue: 260,
    chapters: 5,
    favorite: true,
    readProgress: { chapter: 2, page: 3 },
  },
  {
    title: "Berserk",
    author: "Kentaro Miura",
    status: "ONGOING",
    genres: ["Action", "Adventure", "Horror", "Supernatural"],
    description:
      "Hành trình của Guts — kiếm sĩ mang tấm lòng sắt thép — trong thế giới tăm tối đầy quỷ dữ và số phận nghiệt ngã.",
    year: 1989,
    hue: 20,
    chapters: 4,
    readProgress: { chapter: 1, page: 2 },
  },
  {
    title: "Violet Evergarden",
    alt: "Violet Evergarden",
    author: "Kana Akatsuki",
    status: "COMPLETED",
    genres: ["Drama", "Romance", "Novel Adaptation"],
    description:
      "Cô gái từng là vũ khí chiến tranh học cách trở thành Auto Memory Doll — viết thư thay lời những trái tim chưa thể nói ra.",
    year: 2015,
    hue: 210,
    chapters: 3,
    favorite: true,
    readProgress: { chapter: 3, page: 6 },
  },
  {
    title: "One Punch Man",
    author: "ONE",
    status: "ONGOING",
    genres: ["Action", "Comedy", "Supernatural"],
    description: "Saitama — anh hùng hói đầu đánh bại mọi đối thủ bằng đúng một đấm — và cuộc chiến chống lại... sự nhàm chán.",
    year: 2012,
    hue: 45,
    chapters: 6,
    favorite: true,
  },
  {
    title: "Kimi no Na wa",
    alt: "Your Name",
    author: "Makoto Shinkai",
    status: "COMPLETED",
    genres: ["Romance", "Supernatural"],
    description: "Taki và Mitsuha — hai người xa lạ bỗng nhiên hoán đổi cơ thể nhau, và một sợi dây đỏ vô hình buộc họ vào phép nhiệm màu.",
    year: 2016,
    hue: 330,
    chapters: 3,
  },
  {
    title: "Made in Abyss",
    author: "Akihito Tsukushi",
    status: "HIATUS",
    genres: ["Adventure", "Fantasy", "Mystery"],
    description: "Riko và robot Reg descend vào Abyss — hố sâu vô tận đầy di sản cổ xưa, nơi cái giá cho sự tò mò là không tưởng.",
    year: 2012,
    hue: 160,
    chapters: 4,
    readProgress: { chapter: 2, page: 4 },
  },
  {
    title: "Truyện Việt: Thánh Tích Việt Nam",
    author: "Can Tiểu Thư",
    status: "ONGOING",
    genres: ["Truyện Việt", "Fantasy", "Isekai"],
    description:
      "Lâm Phong xuyên việt về thế giới nơi các thánh tích Việt Nam trở thành năng lực siêu nhiên — từ Trống Đồng Sơn đến Thanh Gươm Thần.",
    year: 2021,
    hue: 10,
    chapters: 5,
  },
  {
    title: "Chainsaw Man",
    author: "Tatsuki Fujimoto",
    status: "ONGOING",
    genres: ["Action", "Supernatural", "Horror"],
    description: "Denji — chàng trẻ nghèo nợ nần — sáp nhập với con chó ma cà rồng kéo cưa và bước vào thế giới săn quỷ đầy bạo lực phi lý.",
    year: 2019,
    hue: 350,
    chapters: 6,
  },
  {
    title: "Yotsuba to!",
    alt: "Yotsuba&!",
    author: "Kiyohiko Azuma",
    status: "HIATUS",
    genres: ["Comedy", "Slice of Life"],
    description: "Cô bé Yotsuba tóc xanh và những ngày hè khám phá thế giới quanh mình — từng điều nhỏ bé đều là cuộc phiêu lưu.",
    year: 2003,
    hue: 130,
    chapters: 4,
  },
  {
    title: "Vinland Saga",
    author: "Makoto Yukimura",
    status: "ONGOING",
    genres: ["Action", "Adventure", "Historical"],
    description: "Thorfinn — thiếu niên Viking trên đường trả thù — dần nhận ra vòng xoáy bạo lực không có điểm dừng và giấc mơ về vùng đất Vinland.",
    year: 2005,
    hue: 195,
    chapters: 5,
    readProgress: { chapter: 1, page: 5 },
  },
  {
    title: "Doraemon",
    author: "Fujiko F. Fujio",
    status: "COMPLETED",
    genres: ["Comedy", "Slice of Life"],
    description: "Mèo máy Doraemon từ thế kỷ 22 và chiếc túi thần kỳ đầy bảo bối giúp Nobita vượt qua mọi rắc rối tuổi thơ.",
    year: 1969,
    hue: 240,
    chapters: 6,
    favorite: true,
  },
  {
    title: "The Horizon",
    author: "JH",
    status: "COMPLETED",
    genres: ["Drama", "Romance"],
    description: "Hai đứa trẻ băng qua cánh đồng hoang sau ngày tận thế — chuyến hành trình lặng lẽ về phía chân trời.",
    year: 2017,
    hue: 80,
    chapters: 3,
  },
];

// ---------------- Image generation ----------------

function hsl(h: number, s: number, l: number): string {
  return `hsl(${h} ${s}% ${l}%)`;
}

async function makeCover(m: DemoManga): Promise<Buffer> {
  // Bảng màu analogous trầm: mọi stop lệch nhau <= 30 do — khong xung dot bo
  const hue = m.hue;
  const svg = `<svg width="600" height="900" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${hsl(hue, 26, 17)}"/>
      <stop offset="55%" stop-color="${hsl((hue + 15) % 360, 28, 12)}"/>
      <stop offset="100%" stop-color="${hsl((hue + 30) % 360, 24, 8)}"/>
    </linearGradient>
  </defs>
  <rect width="600" height="900" fill="url(#bg)"/>
  <circle cx="480" cy="170" r="190" fill="${hsl((hue + 12) % 360, 34, 38)}" opacity="0.32"/>
  <circle cx="90" cy="780" r="240" fill="${hsl((hue + 24) % 360, 30, 34)}" opacity="0.20"/>
  <rect x="30" y="30" width="540" height="840" rx="16" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="2"/>
  <text x="54" y="742" font-family="DejaVu Sans, sans-serif" font-size="30" font-weight="700" fill="rgba(255,255,255,0.55)" letter-spacing="8">MANGA</text>
  <text x="54" y="800" font-family="DejaVu Sans, sans-serif" font-size="52" font-weight="800" fill="#ffffff">${m.title.length > 18 ? m.title.slice(0, 17) + "…" : m.title}</text>
  <text x="54" y="848" font-family="DejaVu Sans, sans-serif" font-size="25" fill="rgba(255,255,255,0.6)">${m.author}</text>
  <rect x="54" y="90" width="9" height="110" rx="4.5" fill="${hsl((hue + 10) % 360, 46, 58)}"/>
  <circle cx="490" cy="470" r="90" fill="none" stroke="${hsl((hue + 15) % 360, 42, 62)}" stroke-width="10" opacity="0.7"/>
  <path d="M 90 620 Q 300 540 520 640" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="6" stroke-linecap="round"/>
  <path d="M 70 680 Q 320 600 540 700" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="5" stroke-linecap="round"/>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function makePage(m: DemoManga, chapter: number, page: number, total: number): Promise<Buffer> {
  // Nền giấy dịu, mực trầm — giống trang truyện thật hơn
  const hue = (m.hue + chapter * 8) % 360;
  const svg = `<svg width="800" height="1150" xmlns="http://www.w3.org/2000/svg">
  <rect width="800" height="1150" fill="${hsl(hue, 12, 93)}"/>
  <rect x="36" y="36" width="728" height="1078" rx="10" fill="${hsl(hue, 16, 97)}" stroke="${hsl(hue, 14, 82)}" stroke-width="2"/>
  <circle cx="400" cy="450" r="200" fill="${hsl(hue, 22, 86)}"/>
  <circle cx="335" cy="405" r="58" fill="${hsl(hue, 26, 78)}" opacity="0.9"/>
  <rect x="478" y="512" width="150" height="150" rx="16" fill="${hsl(hue, 22, 80)}" opacity="0.9"/>
  <text x="400" y="470" font-family="DejaVu Sans, sans-serif" font-size="140" font-weight="800" fill="${hsl(hue, 26, 26)}" text-anchor="middle">${page}</text>
  <text x="400" y="840" font-family="DejaVu Sans, sans-serif" font-size="38" font-weight="600" fill="${hsl(hue, 18, 32)}" text-anchor="middle">${m.title}</text>
  <text x="400" y="898" font-family="DejaVu Sans, sans-serif" font-size="24" fill="${hsl(hue, 12, 48)}" text-anchor="middle">Chương ${chapter} — Trang ${page}/${total}</text>
  <text x="400" y="1058" font-family="DejaVu Sans, sans-serif" font-size="18" fill="${hsl(hue, 10, 68)}" text-anchor="middle">MANGAREADER LOCAL DEMO</text>
</svg>`;
  const buf = await sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
  const meta = await sharp(buf).metadata();
  void meta;
  return buf;
}

// ---------------- Main ----------------

function uuid(): string {
  return crypto.randomUUID();
}

async function main() {
  console.log("=== MangaReader — Seed demo data (local shim) ===");
  if (!existsSync(SHIM_DB)) {
    console.error(`Không tìm thấy shim DB: ${SHIM_DB}`);
    console.error("Chạy mini-services/pgrst-shim trước (bun run dev trong thư mục đó).");
    process.exit(1);
  }
  // s3rver check
  try {
    const res = await fetch(`${S3_ENDPOINT}/${S3_BUCKET}`);
    if (!res.ok) throw new Error(`status ${res.status}`);
  } catch {
    console.error(`Không kết nối được s3rver tại ${S3_ENDPOINT} (bucket ${S3_BUCKET}).`);
    console.error("Chạy mini-services/s3-storage trước.");
    process.exit(1);
  }

  const db = new Database(SHIM_DB);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  const existing = db.query("SELECT COUNT(*) AS n FROM mangas").get() as { n: number };
  if (existing.n > 0 && !FORCE) {
    console.log(`DB đã có ${existing.n} truyện — bỏ qua seed (dùng --force để seed lại từ đầu).`);
    return;
  }
  if (FORCE) {
    console.log("--force: xóa dữ liệu cũ của shim local...");
    db.exec("DELETE FROM reading_history; DELETE FROM reading_progress; DELETE FROM favorites;");
    db.exec("DELETE FROM pages; DELETE FROM storage_objects; DELETE FROM chapters; DELETE FROM manga_genres; DELETE FROM mangas;");
  }

  const ADMIN = "local-admin";
  const now = () => new Date().toISOString();
  const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();

  db.run(
    `INSERT INTO profiles (id, email, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET email = excluded.email`,
    [ADMIN, "admin@manga.vn", ago(60 * 24 * 30), ago(60 * 24 * 30)]
  );

  let totalObjects = 0;
  let totalBytes = 0;

  for (let mi = 0; mi < DEMO.length; mi++) {
    const m = DEMO[mi];
    const mangaId = uuid();
    const createdAt = ago(60 * 24 * (DEMO.length - mi)); // cũ dần theo thứ tự
    const coverKey = `mangas/${mangaId}/covers/cover-${uuid().slice(0, 8)}.png`;

    // 1. Tạo cover + upload
    const coverBuf = await makeCover(m);
    const coverRes = await fetch(`${S3_ENDPOINT}/${S3_BUCKET}/${coverKey}`, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array(coverBuf),
    });
    if (!coverRes.ok) {
      console.error(`Upload cover thất bại (${coverRes.status}): ${m.title}`);
      process.exit(1);
    }
    totalObjects++;
    totalBytes += coverBuf.length;

    // 2. Insert manga
    db.run(
      `INSERT INTO mangas (id, title, alternative_titles, description, author, status, publication_year, cover_image_key, source_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [mangaId, m.title, m.alt ?? null, m.description, m.author, m.status, m.year ?? null, coverKey, createdAt, createdAt]
    );

    // 3. Genres
    for (const g of m.genres) {
      const row = db.query("SELECT id FROM genres WHERE lower(name) = lower(?)").get(g) as { id: string } | null;
      if (row) {
        db.run("INSERT OR IGNORE INTO manga_genres (manga_id, genre_id) VALUES (?, ?)", [mangaId, row.id]);
      }
    }

    // 4. Chapters + pages
    let lastChapterUpdate = createdAt;
    for (let ch = 1; ch <= m.chapters; ch++) {
      const chapterId = uuid();
      const pagesInChapter = 5 + ((ch * 3 + mi) % 4); // 5-8 trang
      const chCreated = ago(60 * 24 * (DEMO.length - mi) - ch * 120); // chương mới dần

      db.run(
        `INSERT INTO chapters (id, manga_id, chapter_number, title, volume, page_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 0, ?, ?)`,
        [chapterId, mangaId, String(ch), null, chCreated, chCreated]
      );

      for (let p = 1; p <= pagesInChapter; p++) {
        const pageBuf = await makePage(m, ch, p, pagesInChapter);
        const objectKey = `mangas/${mangaId}/chapters/${chapterId}/p${String(p).padStart(4, "0")}-${uuid().slice(0, 8)}.jpg`;
        const put = await fetch(`${S3_ENDPOINT}/${S3_BUCKET}/${objectKey}`, {
          method: "PUT",
          headers: { "Content-Type": "image/jpeg" },
          body: new Uint8Array(pageBuf),
        });
        if (!put.ok) {
          console.error(`Upload trang thất bại (${put.status}): ${m.title} ch${ch} p${p}`);
          process.exit(1);
        }
        totalObjects++;
        totalBytes += pageBuf.length;

        db.run(
          `INSERT INTO pages (id, chapter_id, page_number, object_key, file_name, mime_type, file_size, width, height, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 800, 1150, ?)`,
          [uuid(), chapterId, p, objectKey, `${String(p).padStart(3, "0")}.jpg`, "image/jpeg", pageBuf.length, chCreated]
        );
        db.run(
          `INSERT INTO storage_objects (id, object_key, kind, status, file_name, file_size, mime_type, manga_id, chapter_id, created_at, confirmed_at)
           VALUES (?, ?, 'PAGE', 'CONFIRMED', ?, ?, 'image/jpeg', ?, ?, ?, ?)`,
          [uuid(), objectKey, `${String(p).padStart(3, "0")}.jpg`, pageBuf.length, mangaId, chapterId, chCreated, chCreated]
        );
      }
      db.run("UPDATE chapters SET page_count = ? WHERE id = ?", [pagesInChapter, chapterId]);
      lastChapterUpdate = chCreated;
    }
    db.run("UPDATE mangas SET updated_at = ? WHERE id = ?", [lastChapterUpdate, mangaId]);

    // 5. Favorite + progress + history
    if (m.favorite) {
      db.run(
        "INSERT OR IGNORE INTO favorites (user_id, manga_id, created_at) VALUES (?, ?, ?)",
        [ADMIN, mangaId, ago(60 * 24 * 3)]
      );
    }
    if (m.readProgress) {
      const chRow = db
        .query("SELECT id, page_count FROM chapters WHERE manga_id = ? AND CAST(chapter_number AS INTEGER) = ?")
        .get(mangaId, m.readProgress.chapter) as { id: string; page_count: number } | null;
      if (chRow) {
        const page = Math.min(m.readProgress.page, chRow.page_count);
        const updatedAt = ago(30 + mi * 47);
        db.run(
          `INSERT INTO reading_progress (user_id, manga_id, chapter_id, page_number, scroll_position, updated_at)
           VALUES (?, ?, ?, ?, 0.4, ?) ON CONFLICT (user_id, manga_id) DO UPDATE SET
           chapter_id = excluded.chapter_id, page_number = excluded.page_number, updated_at = excluded.updated_at`,
          [ADMIN, mangaId, chRow.id, page, updatedAt]
        );
        db.run(
          `INSERT INTO reading_history (id, user_id, manga_id, chapter_id, page_number, read_at)
           VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, chapter_id) DO UPDATE SET page_number = excluded.page_number, read_at = excluded.read_at`,
          [uuid(), ADMIN, mangaId, chRow.id, page, updatedAt]
        );
      }
    }

    console.log(`  [${mi + 1}/${DEMO.length}] ${m.title} — ${m.chapters} chương`);
  }

  console.log(`\nHoàn tất: ${DEMO.length} truyện, ${totalObjects} object lên s3rver (~${(totalBytes / 1024 / 1024).toFixed(1)} MB).`);
}

void main();
