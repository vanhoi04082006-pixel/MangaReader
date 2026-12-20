-- =============================================================
-- 0007_community.sql
-- Tinh nang cong dong: binh luan, danh gia, theo doi, thong bao.
-- App dung service role (RLS bypass) + kiem tra quyen trong API;
-- policy duoi day la phong thu cho truy cap truc tiep.
-- =============================================================

-- ---- Binh luan (dung chung truyen/phim/tap/chuong) ----
create table if not exists comments (
  id          uuid primary key default uuid_generate_v4(),
  user_id     uuid not null references profiles(id) on delete cascade,
  target_type text not null check (target_type in ('manga', 'chapter', 'video_series', 'video_episode')),
  target_id   uuid not null,
  content     text not null check (char_length(content) between 1 and 2000),
  is_deleted  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists comments_target_idx on comments (target_type, target_id, created_at desc);
create index if not exists comments_user_idx on comments (user_id);

-- ---- Danh gia sao (1-5) cho truyen/phim ----
create table if not exists ratings (
  id          uuid primary key default uuid_generate_v4(),
  user_id     uuid not null references profiles(id) on delete cascade,
  target_type text not null check (target_type in ('manga', 'video_series')),
  target_id   uuid not null,
  score       smallint not null check (score between 1 and 5),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, target_type, target_id)
);
create index if not exists ratings_target_idx on ratings (target_type, target_id);

-- ---- Theo doi bo truyen / bo phim ----
create table if not exists follows (
  user_id     uuid not null references profiles(id) on delete cascade,
  target_type text not null check (target_type in ('manga', 'video_series')),
  target_id   uuid not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, target_type, target_id)
);
create index if not exists follows_target_idx on follows (target_type, target_id);

-- ---- Thong bao trong app ----
create table if not exists notifications (
  id          uuid primary key default uuid_generate_v4(),
  user_id     uuid not null references profiles(id) on delete cascade,
  type        text not null,
  title       text not null,
  body        text,
  link        text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications (user_id, created_at desc);

-- ---- RLS phong thu ----
alter table comments      enable row level security;
alter table ratings       enable row level security;
alter table follows       enable row level security;
alter table notifications enable row level security;

drop policy if exists "comments read" on comments;
create policy "comments read" on comments for select to authenticated using (true);
drop policy if exists "comments insert own" on comments;
create policy "comments insert own" on comments for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "comments update own or admin" on comments;
create policy "comments update own or admin" on comments for update to authenticated
  using (auth.uid() = user_id or public.is_admin()) with check (auth.uid() = user_id or public.is_admin());

drop policy if exists "ratings read" on ratings;
create policy "ratings read" on ratings for select to authenticated using (true);
drop policy if exists "ratings write own" on ratings;
create policy "ratings write own" on ratings for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "follows own" on follows;
create policy "follows own" on follows for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "notifications read own" on notifications;
create policy "notifications read own" on notifications for select to authenticated using (auth.uid() = user_id);
drop policy if exists "notifications update own" on notifications;
create policy "notifications update own" on notifications for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "notifications admin insert" on notifications;
create policy "notifications admin insert" on notifications for insert to authenticated with check (public.is_admin());
