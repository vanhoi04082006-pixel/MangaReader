-- =============================================================
-- MangaReader — Migration 0003: Multi-Storage
--
-- Them he thong nhieu kho luu tru (Cloudflare R2 + Backblaze B2 + ...):
--   storage_providers : cau hinh tung kho (credentials MA HOA neu luu DB)
--   storage_operations: nhat ky sync/migration/health
--   storage_objects.storage_provider_id (+ checksum, etag)
--   RPC reserve/confirm/release/adjust — giu cho dung luong atomic
--   trong DB, chong race condition khi nhieu upload cung luc.
--
-- Cach dung:
--   1. Mo Supabase Dashboard > SQL Editor
--   2. Dan toan bo file nay va Run (idempotent — chay lai duoc)
--
-- An toan du lieu:
--   - Khong sua/xoa bat ky du lieu nao hien co. Cot moi deu NULLable/default.
--   - App TU PROBE bang/cot (getDbModeStatus) — deploy truoc/sau khi chay
--     migration deu hoat dong: truoc migration app dung provider tu env
--     (R2/B2) voi prefix key `p-<code>/...` cho kho khong mac dinh.
--   - Sau khi Run: chay `bun run scripts/backfill-storage-providers.ts`
--     (dry-run mac dinh) roi `--apply` de gan provider cho anh cu + sync quota.
--
-- Canh bao chi phi: nguong chan (threshold) o day la gioi han PHIA APP.
-- No khong dam bao tuyet doi khong phat sinh hoa phi tu nha cung cap
-- (version cu, multipart dang do, dung luong ngoai ung dung...).
-- =============================================================

create extension if not exists "uuid-ossp";

-- ============ STORAGE_PROVIDERS ============
create table if not exists storage_providers (
  id                        uuid primary key default uuid_generate_v4(),
  code                      text unique not null,           -- vd: cloudflare-r2, backblaze-b2 (on dinh cho seed/env)
  name                      text not null,
  provider_type             text not null check (provider_type in ('cloudflare-r2','backblaze-b2','amazon-s3','s3-compatible')),
  bucket_name               text not null,
  endpoint                  text not null,
  region                    text,
  credential_source         text not null default 'env' check (credential_source in ('env','db')),
  encrypted_access_key_id   text,                            -- AES-256-GCM (STORAGE_ENCRYPTION_KEY), null khi source='env'
  encrypted_secret_access_key text,
  free_quota_bytes          bigint not null default 0,       -- han muc mien phi cua nha cung cap
  quota_bytes               bigint not null default 0,       -- han muc cau hinh (mac dinh = free tier)
  threshold_bytes           bigint not null default 0,       -- nguong dung nhan upload (<= quota)
  used_bytes                bigint not null default 0,       -- duy tri boi RPC + sync (ground truth = SUM storage_objects)
  reserved_bytes            bigint not null default 0,       -- giu cho cho upload dang thuc hien (RPC)
  bucket_bytes              bigint,                          -- tong bytes tren bucket (khi sync co quet bucket; null = chua quet)
  bucket_object_count       integer,
  object_count              integer not null default 0,
  priority                  integer not null default 100,    -- nho hon = uu tien hon (priority-fill)
  enabled                   boolean not null default true,
  read_only                 boolean not null default false,
  health_status             text not null default 'unknown' check (health_status in ('healthy','error','unknown')),
  last_health_check_at      timestamptz,
  last_sync_at              timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create index if not exists idx_storage_providers_priority on storage_providers (priority);

-- ============ STORAGE_OBJECTS: gan kho + checksum/etag ============
alter table storage_objects
  add column if not exists storage_provider_id uuid references storage_providers(id) on delete set null,
  add column if not exists checksum text,
  add column if not exists etag text;
create index if not exists idx_storage_provider on storage_objects (storage_provider_id);

-- ============ STORAGE_OPERATIONS ============
create table if not exists storage_operations (
  id                  uuid primary key default uuid_generate_v4(),
  type                text not null,                          -- SYNC | MIGRATE | MIGRATE_PLAN | HEALTHCHECK | ...
  source_provider_id  uuid references storage_providers(id) on delete set null,
  dest_provider_id    uuid references storage_providers(id) on delete set null,
  status              text not null default 'PLANNED',        -- PLANNED|RUNNING|PAUSED|COMPLETED|COMPLETED_WITH_ERRORS|CANCELLED|FAILED
  total_count         integer not null default 0,
  completed_count     integer not null default 0,
  failed_count        integer not null default 0,
  total_bytes         bigint not null default 0,
  transferred_bytes   bigint not null default 0,
  payload             jsonb,
  error_details       text,
  retry_count         integer not null default 0,
  started_at          timestamptz,
  completed_at        timestamptz,
  created_by          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists idx_storage_ops_type_created on storage_operations (type, created_at desc);
create index if not exists idx_storage_ops_status on storage_operations (status);

-- ============ RPC: reserve/confirm/release/adjust (atomic) ============
-- Reserve: chi thanh cong neu used+reserved+bytes <= threshold.
-- UPDATE co dieu kien tren 1 row la atomic o Postgres -> khong race.
create or replace function public.storage_reserve(p_provider_id uuid, p_bytes bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare ok boolean;
begin
  if p_bytes is null or p_bytes < 0 then return false; end if;
  update storage_providers
     set reserved_bytes = reserved_bytes + p_bytes,
         updated_at = now()
   where id = p_provider_id
     and enabled
     and not read_only
     and used_bytes + reserved_bytes + p_bytes <= threshold_bytes
  returning true into ok;
  return coalesce(ok, false);
end;
$$;

create or replace function public.storage_confirm_reservation(
  p_provider_id uuid, p_declared bigint, p_actual bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update storage_providers
     set reserved_bytes = greatest(0, reserved_bytes - coalesce(p_declared, 0)),
         used_bytes     = greatest(0, used_bytes + coalesce(p_actual, 0)),
         updated_at     = now()
   where id = p_provider_id;
end;
$$;

create or replace function public.storage_release_reservation(
  p_provider_id uuid, p_bytes bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update storage_providers
     set reserved_bytes = greatest(0, reserved_bytes - coalesce(p_bytes, 0)),
         updated_at = now()
   where id = p_provider_id;
end;
$$;

create or replace function public.storage_adjust_used(
  p_provider_id uuid, p_delta bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update storage_providers
     set used_bytes = greatest(0, used_bytes + coalesce(p_delta, 0)),
         updated_at = now()
   where id = p_provider_id;
end;
$$;

-- Chi service_role (app server) duoc goi RPC — anon/authenticated khong.
revoke all on function public.storage_reserve(uuid, bigint) from public;
revoke all on function public.storage_confirm_reservation(uuid, bigint, bigint) from public;
revoke all on function public.storage_release_reservation(uuid, bigint) from public;
revoke all on function public.storage_adjust_used(uuid, bigint) from public;
grant execute on function public.storage_reserve(uuid, bigint) to service_role;
grant execute on function public.storage_confirm_reservation(uuid, bigint, bigint) to service_role;
grant execute on function public.storage_release_reservation(uuid, bigint) to service_role;
grant execute on function public.storage_adjust_used(uuid, bigint) to service_role;

-- ============ RLS (admin-only, giong cac bang khac) ============
-- App truy cap qua service_role (bypass RLS) tu server. RLS o day chan
-- PostgREST bang publishable/anon key va user khong phai admin.
alter table storage_providers  enable row level security;
alter table storage_operations enable row level security;

drop policy if exists "storage_providers admin all" on storage_providers;
create policy "storage_providers admin all"
  on storage_providers for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "storage_operations admin all" on storage_operations;
create policy "storage_operations admin all"
  on storage_operations for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Luu y: is_admin() duoc dinh nghia trong 0001_init.sql.
-- Neu bang app_config chua co admin_user_id, cac policy tren se chan tat ca
-- truy cap qua PostgREST bang key thuong — app van hoat dong qua service_role.
