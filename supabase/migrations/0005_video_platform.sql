-- =============================================================
-- MangaReader — Migration 0005: Video Platform (Cinema)
--
-- Them he thong Cinema tach biet khoi Manga:
--   video_series / video_episodes / video_sources / video_subtitles
--   video_genres / video_series_genres
--   video_favorites / watch_progress / watch_history
--   video_import_batches / video_import_items / video_processing_jobs
--   storage_objects: mo rong kind (VIDEO...) + gan series/episode
--   storage_providers.media_purpose: manga | video | mixed | read_only
--
-- An toan: chi them bang/cot moi, khong sua du lieu hien co.
-- Idempotent de chay lai. Cach dung: Supabase SQL Editor hoac
-- `supabase db query --linked -f supabase/migrations/0005_video_platform.sql`
-- =============================================================

create extension if not exists "uuid-ossp";

-- ============ VIDEO GENRES ============
create table if not exists video_genres (
  id         uuid primary key default uuid_generate_v4(),
  name       text unique not null,
  created_at timestamptz not null default now()
);

-- ============ VIDEO SERIES ============
create table if not exists video_series (
  id                 uuid primary key default uuid_generate_v4(),
  title              text not null,
  slug               text unique not null,
  alternative_titles text,
  description        text,
  cover_image_key    text,
  banner_image_key   text,
  release_year       int,
  status             text not null default 'ONGOING'
                       check (status in ('ONGOING','COMPLETED','HIATUS','DROPPED')),
  is_published       boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists idx_video_series_title on video_series (title);
create index if not exists idx_video_series_published on video_series (is_published, updated_at desc);

create table if not exists video_series_genres (
  series_id uuid not null references video_series(id) on delete cascade,
  genre_id  uuid not null references video_genres(id) on delete cascade,
  primary key (series_id, genre_id)
);
create index if not exists idx_video_series_genres_genre on video_series_genres (genre_id);

-- ============ VIDEO EPISODES ============
create table if not exists video_episodes (
  id                uuid primary key default uuid_generate_v4(),
  series_id         uuid not null references video_series(id) on delete cascade,
  episode_number    text not null,          -- chuan hoa: "1", "12.5", "OVA", "Special"
  episode_sort      float8 not null default 0,  -- sap xep so hoc (OVA/Special dat cuoi: 9999+)
  season_number     int not null default 1,
  title             text,
  thumbnail_key     text,
  duration_sec      float8,
  description       text,
  processing_status text not null default 'QUEUED'
                      check (processing_status in ('QUEUED','ANALYZING','ENCODING','VALIDATING','UPLOADING','VERIFYING','READY','FAILED','CANCELLED')),
  is_published      boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists idx_video_episodes_series on video_episodes (series_id, season_number, episode_sort);
create unique index if not exists uq_video_episodes_number
  on video_episodes (series_id, season_number, episode_number);

-- ============ VIDEO SOURCES ============
create table if not exists video_sources (
  id                   uuid primary key default uuid_generate_v4(),
  episode_id           uuid not null references video_episodes(id) on delete cascade,
  storage_provider_id  uuid references storage_providers(id) on delete set null,
  object_key           text unique not null,
  mime_type            text,
  container            text,               -- webm | mp4 | mkv...
  video_codec          text,               -- av1 | h264 | vp9...
  audio_codec          text,               -- opus | aac...
  resolution_w         int,
  resolution_h         int,
  fps                  float8,
  bitrate              bigint,             -- tong bitrate (bps), 0 neu khong ro
  file_size            bigint not null default 0,
  original_file_size   bigint,
  compression_ratio    float8,             -- file_size / original_file_size (0..1)
  checksum             text,               -- sha256 hex
  etag                 text,
  is_original          boolean not null default false,
  is_playback_primary  boolean not null default false,
  processing_status    text not null default 'READY',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists idx_video_sources_episode on video_sources (episode_id);

create table if not exists video_subtitles (
  id         uuid primary key default uuid_generate_v4(),
  episode_id uuid not null references video_episodes(id) on delete cascade,
  language   text not null,
  label      text,
  object_key text,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

-- ============ FAVORITES / WATCH ============
create table if not exists video_favorites (
  user_id    uuid not null references profiles(id) on delete cascade,
  series_id  uuid not null references video_series(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, series_id)
);

create table if not exists watch_progress (
  user_id      uuid not null references profiles(id) on delete cascade,
  series_id    uuid not null references video_series(id) on delete cascade,
  episode_id   uuid not null references video_episodes(id) on delete cascade,
  position_sec float8 not null default 0,
  duration_sec float8 not null default 0,
  percent      float8 not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (user_id, episode_id)
);
create index if not exists idx_watch_progress_user_updated on watch_progress (user_id, updated_at desc);

create table if not exists watch_history (
  id          uuid primary key default uuid_generate_v4(),
  user_id     uuid not null references profiles(id) on delete cascade,
  series_id   uuid not null references video_series(id) on delete cascade,
  episode_id  uuid not null references video_episodes(id) on delete cascade,
  watched_at  timestamptz not null default now(),
  unique (user_id, episode_id)
);
create index if not exists idx_watch_history_user on watch_history (user_id, watched_at desc);

-- ============ IMPORT + PROCESSING ============
create table if not exists video_import_batches (
  id              uuid primary key default uuid_generate_v4(),
  series_id       uuid not null references video_series(id) on delete cascade,
  status          text not null default 'PENDING',
  total_items     int not null default 0,
  completed_items int not null default 0,
  failed_items    int not null default 0,
  profile         text,
  created_by      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists video_import_items (
  id                    uuid primary key default uuid_generate_v4(),
  batch_id              uuid not null references video_import_batches(id) on delete cascade,
  episode_id            uuid references video_episodes(id) on delete set null,
  video_filename        text,
  thumbnail_filename    text,
  staging_object_key    text,
  thumbnail_object_key  text,
  episode_number        text,
  season_number         int not null default 1,
  status                text not null default 'PENDING',
  error                 text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists idx_video_import_items_batch on video_import_items (batch_id);

create table if not exists video_processing_jobs (
  id                    uuid primary key default uuid_generate_v4(),
  batch_id              uuid references video_import_batches(id) on delete set null,
  import_item_id        uuid references video_import_items(id) on delete cascade,
  episode_id            uuid not null references video_episodes(id) on delete cascade,
  series_id             uuid not null references video_series(id) on delete cascade,
  source_object_key     text not null,
  staging_provider_id   uuid references storage_providers(id) on delete set null,
  profile               text not null default 'balanced',
  status                text not null default 'QUEUED',
  stage                 text,
  progress_pct          int not null default 0,
  retry_count           int not null default 0,
  lease_worker_id       text,
  lease_expires_at      timestamptz,
  error                 text,
  result_source_id      uuid references video_sources(id) on delete set null,
  original_size         bigint,
  compressed_size       bigint,
  bitrate_before        bigint,
  bitrate_after         bigint,
  encoding_duration_sec int,
  validation_result     text,
  started_at            timestamptz,
  completed_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists idx_video_jobs_status_created on video_processing_jobs (status, created_at);

-- ============ STORAGE: media_purpose + kinds video ============
alter table storage_providers
  add column if not exists media_purpose text not null default 'mixed'
    check (media_purpose in ('manga','video','mixed','read_only'));

-- Phan bo mac dinh theo bucket hien co (khong dung dung luong manga cho video o kho 1/3):
update storage_providers set media_purpose = 'manga' where bucket_name = 'manga-storage';
update storage_providers set media_purpose = 'mixed' where bucket_name = 'mangareader-storage-02';
update storage_providers set media_purpose = 'manga' where bucket_name = 'mangareader-storage-03';
update storage_providers set media_purpose = 'mixed' where bucket_name = 'mangareader-storage-04';

alter table storage_objects
  add column if not exists video_series_id uuid references video_series(id) on delete set null,
  add column if not exists video_episode_id uuid references video_episodes(id) on delete set null;
create index if not exists idx_storage_video_series on storage_objects (video_series_id);
create index if not exists idx_storage_video_episode on storage_objects (video_episode_id);

-- Mo rong kind: PAGE|COVER|VIDEO|THUMBNAIL|VIDEO_COVER|EPISODE_THUMBNAIL|VIDEO_STAGING
alter table storage_objects drop constraint if exists storage_objects_kind_check;
alter table storage_objects add constraint storage_objects_kind_check
  check (kind in ('PAGE','COVER','VIDEO','THUMBNAIL','VIDEO_COVER','EPISODE_THUMBNAIL','VIDEO_STAGING'));

-- ============ RLS (admin-only nhu cac bang khac) ============
do $$
declare t text;
begin
  foreach t in array array[
    'video_series','video_episodes','video_sources','video_subtitles',
    'video_genres','video_series_genres','video_favorites',
    'watch_progress','watch_history',
    'video_import_batches','video_import_items','video_processing_jobs'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "%s admin all" on %I', t, t);
    execute format(
      'create policy "%s admin all" on %I for all to authenticated using (public.is_admin()) with check (public.is_admin())',
      t, t
    );
  end loop;
end $$;
