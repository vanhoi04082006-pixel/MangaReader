// =============================================================
// PostgREST shim — SQLite DDL (mirror của supabase/migrations)
// Types chuyển đổi: uuid -> TEXT, timestamptz -> TEXT (ISO),
// bigint -> INTEGER, double precision -> REAL.
// Không có trigger (đúng như migration gốc — upsert PostgREST
// chỉ UPDATE các cột có trong payload).
// =============================================================

export const DDL = `
CREATE TABLE IF NOT EXISTS app_config (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS profiles (
  id          TEXT PRIMARY KEY,
  email       TEXT UNIQUE NOT NULL,
  display_name TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS mangas (
  id                 TEXT PRIMARY KEY,
  title              TEXT NOT NULL,
  alternative_titles TEXT,
  description        TEXT,
  author             TEXT,
  artist             TEXT,
  status             TEXT NOT NULL DEFAULT 'ONGOING',
  publication_year   INTEGER,
  cover_image_key    TEXT,
  source_url         TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_mangas_title ON mangas (title);
CREATE INDEX IF NOT EXISTS idx_mangas_status ON mangas (status);
CREATE INDEX IF NOT EXISTS idx_mangas_created_at ON mangas (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mangas_updated_at ON mangas (updated_at DESC);

CREATE TABLE IF NOT EXISTS genres (
  id   TEXT PRIMARY KEY,
  name TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS manga_genres (
  manga_id TEXT NOT NULL REFERENCES mangas(id) ON DELETE CASCADE,
  genre_id TEXT NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (manga_id, genre_id)
);
CREATE INDEX IF NOT EXISTS idx_manga_genres_genre ON manga_genres (genre_id);

CREATE TABLE IF NOT EXISTS chapters (
  id            TEXT PRIMARY KEY,
  manga_id      TEXT NOT NULL REFERENCES mangas(id) ON DELETE CASCADE,
  chapter_number TEXT NOT NULL,
  title         TEXT,
  volume        TEXT,
  page_count    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (manga_id, chapter_number)
);
CREATE INDEX IF NOT EXISTS idx_chapters_manga ON chapters (manga_id);

CREATE TABLE IF NOT EXISTS pages (
  id         TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  object_key TEXT UNIQUE NOT NULL,
  file_name  TEXT NOT NULL,
  mime_type  TEXT NOT NULL,
  file_size  INTEGER NOT NULL DEFAULT 0,
  width      INTEGER,
  height     INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (chapter_id, page_number)
);
CREATE INDEX IF NOT EXISTS idx_pages_chapter ON pages (chapter_id);
CREATE INDEX IF NOT EXISTS idx_pages_object_key ON pages (object_key);

CREATE TABLE IF NOT EXISTS favorites (
  user_id    TEXT NOT NULL,
  manga_id   TEXT NOT NULL REFERENCES mangas(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, manga_id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_manga ON favorites (manga_id);

CREATE TABLE IF NOT EXISTS reading_progress (
  user_id         TEXT NOT NULL,
  manga_id        TEXT NOT NULL,
  chapter_id      TEXT NOT NULL,
  page_number     INTEGER NOT NULL DEFAULT 1,
  scroll_position REAL NOT NULL DEFAULT 0,
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, manga_id)
);
CREATE INDEX IF NOT EXISTS idx_progress_updated ON reading_progress (updated_at DESC);

CREATE TABLE IF NOT EXISTS reading_history (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  manga_id   TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  page_number INTEGER NOT NULL DEFAULT 1,
  read_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, chapter_id)
);
CREATE INDEX IF NOT EXISTS idx_history_user_read ON reading_history (user_id, read_at DESC);

CREATE TABLE IF NOT EXISTS storage_objects (
  id           TEXT PRIMARY KEY,
  object_key   TEXT UNIQUE NOT NULL,
  kind         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'PENDING',
  file_name    TEXT,
  file_size    INTEGER NOT NULL DEFAULT 0,
  mime_type    TEXT,
  manga_id     TEXT REFERENCES mangas(id) ON DELETE SET NULL,
  chapter_id   TEXT REFERENCES chapters(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_storage_status_created ON storage_objects (status, created_at);
CREATE INDEX IF NOT EXISTS idx_storage_manga ON storage_objects (manga_id);
CREATE INDEX IF NOT EXISTS idx_storage_chapter ON storage_objects (chapter_id);

CREATE TABLE IF NOT EXISTS rate_limit_hits (
  key          TEXT NOT NULL,
  window_start TEXT NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_window ON rate_limit_hits (window_start);
`;

/** FK map: table -> [{col, refTable, refCol}] (giống migration SQL). */
export const FOREIGN_KEYS: Record<string, Array<{ col: string; refTable: string; refCol: string }>> = {
  manga_genres: [
    { col: "manga_id", refTable: "mangas", refCol: "id" },
    { col: "genre_id", refTable: "genres", refCol: "id" },
  ],
  chapters: [{ col: "manga_id", refTable: "mangas", refCol: "id" }],
  pages: [{ col: "chapter_id", refTable: "chapters", refCol: "id" }],
  favorites: [
    { col: "user_id", refTable: "profiles", refCol: "id" },
    { col: "manga_id", refTable: "mangas", refCol: "id" },
  ],
  reading_progress: [
    { col: "user_id", refTable: "profiles", refCol: "id" },
    { col: "manga_id", refTable: "mangas", refCol: "id" },
    { col: "chapter_id", refTable: "chapters", refCol: "id" },
  ],
  reading_history: [
    { col: "user_id", refTable: "profiles", refCol: "id" },
    { col: "manga_id", refTable: "mangas", refCol: "id" },
    { col: "chapter_id", refTable: "chapters", refCol: "id" },
  ],
  storage_objects: [
    { col: "manga_id", refTable: "mangas", refCol: "id" },
    { col: "chapter_id", refTable: "chapters", refCol: "id" },
  ],
};

/** Conflict target mặc định khi upsert không có on_conflict (PostgREST dùng PK). */
export const PRIMARY_KEYS: Record<string, string[]> = {
  app_config: ["key"],
  profiles: ["id"],
  mangas: ["id"],
  genres: ["id"],
  manga_genres: ["manga_id", "genre_id"],
  chapters: ["id"],
  pages: ["id"],
  favorites: ["user_id", "manga_id"],
  reading_progress: ["user_id", "manga_id"],
  reading_history: ["id"],
  storage_objects: ["id"],
  rate_limit_hits: ["key", "window_start"],
};

/** Cột có default uuid_generate_v4() trong migration. */
export const UUID_ID_TABLES = new Set(["mangas", "genres", "chapters", "pages", "reading_history", "storage_objects"]);

/**
 * Kiểu cột theo DDL — dùng để coerce giá trị filter (PostgREST gửi
 * raw string; Postgres so sánh theo kiểu cột, SQLite thì phải đúng kiểu).
 * TEXT columns phải giữ nguyên chuỗi (vd chapter_number "5.5").
 */
export const COLUMN_TYPES: Record<string, Record<string, "text" | "int" | "real">> = {
  app_config: { key: "text", value: "text", updated_at: "text" },
  profiles: { id: "text", email: "text", display_name: "text", created_at: "text", updated_at: "text" },
  mangas: {
    id: "text", title: "text", alternative_titles: "text", description: "text", author: "text",
    artist: "text", status: "text", publication_year: "int", cover_image_key: "text",
    source_url: "text", created_at: "text", updated_at: "text",
  },
  genres: { id: "text", name: "text" },
  manga_genres: { manga_id: "text", genre_id: "text" },
  chapters: {
    id: "text", manga_id: "text", chapter_number: "text", title: "text", volume: "text",
    page_count: "int", created_at: "text", updated_at: "text",
  },
  pages: {
    id: "text", chapter_id: "text", page_number: "int", object_key: "text", file_name: "text",
    mime_type: "text", file_size: "int", width: "int", height: "int", created_at: "text",
  },
  favorites: { user_id: "text", manga_id: "text", created_at: "text" },
  reading_progress: {
    user_id: "text", manga_id: "text", chapter_id: "text", page_number: "int",
    scroll_position: "real", updated_at: "text",
  },
  reading_history: {
    id: "text", user_id: "text", manga_id: "text", chapter_id: "text", page_number: "int", read_at: "text",
  },
  storage_objects: {
    id: "text", object_key: "text", kind: "text", status: "text", file_name: "text",
    file_size: "int", mime_type: "text", manga_id: "text", chapter_id: "text",
    created_at: "text", confirmed_at: "text",
  },
  rate_limit_hits: { key: "text", window_start: "text", count: "int" },
};

export function initSeed(db: import("bun:sqlite").Database): void {
  // app_config seed — khớp migration 0001 (on conflict do nothing)
  db.run(
    "INSERT OR IGNORE INTO app_config (key, value) VALUES ('admin_user_id', '7228d6e8-3f7b-4443-bdb6-1543b7afb4d6')"
  );
}
