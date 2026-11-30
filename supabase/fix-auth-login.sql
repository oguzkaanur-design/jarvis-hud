-- ============================================================
--  Mürekkep · "Database error granting user" onarımı
--  Supabase Dashboard → SQL Editor → New query
--  Bu dosyanın tamamını yapıştırıp Run'a bas.
--
--  Neden: Supabase Auth, şifre doğru olduktan sonra oturumu verirken
--  auth.users satırını günceller (last_sign_in_at) ve oturum kayıtlarını
--  yazar. auth tablolarına sonradan eklenmiş bozuk bir tetikleyici bu
--  yazmayı iptal edince giriş "Database error granting user" ile biter.
--
--  Bu betik yalnızca bu uygulamanın kurmadığı özel tetikleyicileri
--  kaldırır; on_auth_user_created'i belgelenmiş hâliyle yeniden kurar.
--  Betiğin sonunda onarım öncesi tetikleyici listesi görünür.
-- ============================================================

-- 1) Onarım öncesi özel auth tetikleyicilerini sakla.
drop table if exists murekkep_auth_triggers;
create temp table murekkep_auth_triggers as
select c.relname as tablo,
       t.tgname as tetikleyici,
       p.proname as fonksiyon,
       p.prosecdef as security_definer,
       p.proconfig as ayarlar
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
join pg_proc p on p.oid = t.tgfoid
where n.nspname = 'auth'
  and c.relname in ('users', 'sessions', 'refresh_tokens', 'identities')
  and not t.tgisinternal;

-- 2) Giriş sırasında çalışan özel tetikleyicileri kaldır.
--    (on_auth_user_created dokunulmaz; 3. adımda yeniden kuruluyor.)
do $$
declare item record;
begin
  for item in
    select c.relname as tablo, t.tgname
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'auth'
      and c.relname in ('users', 'sessions', 'refresh_tokens', 'identities')
      and not t.tgisinternal
      and not (c.relname = 'users' and t.tgname = 'on_auth_user_created')
  loop
    execute format('drop trigger if exists %I on auth.%I', item.tgname, item.tablo);
    raise notice 'Kaldırıldı: auth.% üzerinde %', item.tablo, item.tgname;
  end loop;
end $$;

-- 3) Profil tetikleyicisini belgelenmiş hâliyle yeniden kur.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '',
  created_at bigint not null default 0
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, name, created_at)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      split_part(coalesce(new.email, ''), '@', 1)
    ),
    (extract(epoch from now()) * 1000)::bigint
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4) Onarım öncesi liste: burada giriş tetikleyicisi görünüyorsa
--    kaldırılan odur. Liste boşsa sorun bir tetikleyici değildir;
--    Supabase → Logs → Auth / Postgres kaydındaki asıl hatayı bul.
select * from murekkep_auth_triggers;
