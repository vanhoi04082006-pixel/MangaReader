-- =============================================================
-- 0004 — Rate limiter ATOMIC (server-side upsert + increment)
-- (Danh so 0004 vi 0003_multi_storage.sql da duoc ap tren production truoc.)
--
-- VẤN ĐỀ cũ (src/lib/rate-limit.ts select→update client-side):
-- hai request đồng thời trong cùng cửa sổ đều SELECT count=N (không
-- có row) → cả hai INSERT → race unique violation → một request bị
-- tính count=limit+1 sai, hoặc select→update bị lost-update khiến
-- đếm bị giảm (cửa sổ fixed-window race).
--
-- GIẢI PHÁP: một thao tác UPSERT atomic trong Postgres —
-- INSERT ... ON CONFLICT (key, window_start) DO UPDATE count = count + 1
-- RETURNING count. Toàn bộ trong MỘT statement, không còn cửa sổ race.
--
-- Triển khai an toàn:
-- - SECURITY DEFINER: chạy với quyền owner (bảng rate_limit_hits),
--   tham số hóa hoàn toàn qua PostgREST RPC (không ghép chuỗi).
-- - REVOKE từ public/anon/authenticated: chỉ service_role (app server)
--   được gọi — client công khai không thể đếm/giả mạo rate limit.
--
-- Tương thích ngược: app gọi RPC và TỰ FALLBACK về logic client-side
-- cũ khi hàm chưa được áp (môi trường dev shim, hoặc migration này
-- chưa chạy trên project thật) — không bắt buộc áp song song.
-- =============================================================

create or replace function public.rate_limit_hit(p_key text, p_window_start timestamptz)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  new_count integer;
begin
  insert into public.rate_limit_hits (key, window_start, count)
  values (p_key, p_window_start, 1)
  on conflict (key, window_start)
  do update set count = public.rate_limit_hits.count + 1
  returning count into new_count;
  return new_count;
end;
$$;

-- Chỉ service_role (server app, service key) được thực thi.
revoke execute on function public.rate_limit_hit(text, timestamptz) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, timestamptz) to service_role;
