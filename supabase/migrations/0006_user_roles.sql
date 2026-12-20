-- =============================================================
-- 0006_user_roles.sql
-- Vai tro nguoi dung cho nen tang nhieu nguoi dung:
--   admin = quan tri noi dung / he thong, user = chi xem & tuong tac.
-- App truy cap Supabase bang service role (RLS bypass) va kiem tra
-- quyen tap trung trong API (requireAdmin). Cap nhat them is_admin()
-- de cac policy truy cap truc tiep (neu dung) dong bo theo role.
-- =============================================================

alter table profiles add column if not exists role text not null default 'user';
alter table profiles add column if not exists is_blocked boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_role_check'
  ) then
    alter table profiles add constraint profiles_role_check check (role in ('admin', 'user'));
  end if;
end $$;

create index if not exists profiles_role_idx on profiles(role);

-- is_admin(): admin theo role trong profiles HOAC theo pin admin goc
-- (app_config.admin_user_id) de khong mat quyen khi dong profile chua
-- duoc nang vai tro. Chi dung cho truy cap truc tiep qua PostgREST/RLS;
-- API cua app kiem tra quyen trong tang service.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from profiles p where p.id = auth.uid() and p.role = 'admin'
  ) or exists(
    select 1 from app_config
    where key = 'admin_user_id' and value = (auth.uid())::text
  )
$$;
