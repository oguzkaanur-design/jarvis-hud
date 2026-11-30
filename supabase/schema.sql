-- ============================================================
--  Mürekkep · Supabase kurulumu
--  Supabase Dashboard → SQL Editor → New query
--  Bu dosyanın tamamını yapıştırıp Run'a bas.
--  Birden fazla kez çalıştırmak güvenlidir.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Profiller (ad, Google hesabından gelir)
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 2) Notlar
-- ------------------------------------------------------------
create table if not exists public.notes (
  id text not null,
  owner_sub uuid not null references auth.users (id) on delete cascade,
  title text not null default '',
  body text not null default '',
  tags jsonb not null default '[]'::jsonb,
  folder text not null default '',
  color text not null default 'none',
  ink jsonb not null default '[]'::jsonb,
  template text not null default 'blank',
  page_color text not null default 'default',
  pinned boolean not null default false,
  archived boolean not null default false,
  deleted boolean not null default false,
  rev integer not null default 0,
  created_at bigint not null,
  updated_at bigint not null,
  primary key (id, owner_sub)
);

create index if not exists notes_owner_updated
  on public.notes (owner_sub, updated_at desc);
create index if not exists notes_owner_live
  on public.notes (owner_sub, deleted, updated_at desc);

-- Metin arama: D1'deki FTS5 tablosunun Postgres karşılığı.
alter table public.notes
  add column if not exists search tsvector
  generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(body, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(folder, '')), 'C')
  ) stored;
create index if not exists notes_search_idx
  on public.notes using gin (search);

-- ------------------------------------------------------------
-- 3) Defterler, bloklar, sürümler, ekler, yedekler
-- ------------------------------------------------------------
create table if not exists public.notebooks (
  id text not null,
  owner_sub uuid not null references auth.users (id) on delete cascade,
  name text not null default '',
  deleted boolean not null default false,
  created_at bigint not null,
  updated_at bigint not null,
  primary key (id, owner_sub)
);
create index if not exists notebooks_owner_updated
  on public.notebooks (owner_sub, updated_at desc);

create table if not exists public.blocks (
  id text not null,
  owner_sub uuid not null references auth.users (id) on delete cascade,
  name text not null default '',
  text text not null default '',
  created_at bigint not null,
  updated_at bigint not null,
  deleted boolean not null default false,
  primary key (id, owner_sub)
);
create index if not exists blocks_owner_updated
  on public.blocks (owner_sub, updated_at desc);

create table if not exists public.note_versions (
  id text primary key,
  owner_sub uuid not null references auth.users (id) on delete cascade,
  note_id text not null,
  rev integer not null,
  title text not null default '',
  body text not null default '',
  tags jsonb not null default '[]'::jsonb,
  folder text not null default '',
  color text not null default 'none',
  ink jsonb not null default '[]'::jsonb,
  template text not null default 'blank',
  page_color text not null default 'default',
  created_at bigint not null
);
create index if not exists note_versions_owner_note
  on public.note_versions (owner_sub, note_id, rev desc);

create table if not exists public.attachments (
  id text primary key,
  owner_sub uuid not null references auth.users (id) on delete cascade,
  note_id text not null default '',
  name text not null default '',
  mime text not null default '',
  size bigint not null default 0,
  created_at bigint not null
);
create index if not exists attachments_owner_note
  on public.attachments (owner_sub, note_id);

create table if not exists public.backups (
  id text primary key,
  owner_sub uuid not null references auth.users (id) on delete cascade,
  week text not null default '',
  kind text not null default 'manual',
  key text not null default '',
  checksum text not null default '',
  note_count integer not null default 0,
  notebook_count integer not null default 0,
  size bigint not null default 0,
  created_at bigint not null,
  -- The snapshot itself, so a restore needs no second storage hop.
  data jsonb
);
alter table public.backups add column if not exists data jsonb;
create index if not exists backups_owner_time
  on public.backups (owner_sub, created_at desc);
create unique index if not exists backups_auto_week
  on public.backups (owner_sub, week) where kind = 'auto';

create table if not exists public.backup_state (
  owner_sub uuid primary key references auth.users (id) on delete cascade,
  last_attempt_at bigint not null default 0,
  last_error text not null default ''
);

-- ------------------------------------------------------------
-- 4) Tercihler ve hata kayıtları
-- ------------------------------------------------------------
create table if not exists public.user_prefs (
  owner_sub uuid primary key references auth.users (id) on delete cascade,
  prefs jsonb not null default '{}'::jsonb,
  updated_at bigint not null
);

create table if not exists public.client_errors (
  id text primary key,
  owner_sub uuid references auth.users (id) on delete set null,
  kind text not null default '',
  message text not null default '',
  detail text not null default '',
  route text not null default '',
  agent text not null default '',
  created_at bigint not null
);
create index if not exists client_errors_time
  on public.client_errors (created_at desc);

-- ------------------------------------------------------------
-- 5) Satır düzeyi güvenlik: herkes yalnızca kendi satırını görür
-- ------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'notes', 'notebooks', 'blocks', 'note_versions', 'attachments',
    'backups', 'backup_state', 'user_prefs', 'client_errors'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format(
      'create policy owner_all on public.%I for all to authenticated
         using (owner_sub = auth.uid())
         with check (owner_sub = auth.uid())',
      t
    );
  end loop;
end;
$$;

alter table public.profiles enable row level security;
drop policy if exists profiles_self on public.profiles;
create policy profiles_self on public.profiles
  for all to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ------------------------------------------------------------
-- 6) Ek dosyalar için kova
--    Kova özeldir: doğrudan adresle okunamaz. Yol düzeni <ek-kimliği>
--    (uuid) ve sahiplik, ek satırı üzerinden denetlenir. Gösterim için
--    Worker kısa ömürlü imzalı adres üretir (/api/files/<id>), böylece
--    notların içindeki eski bağlantılar da çalışmaya devam eder.
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('murekkep-files', 'murekkep-files', false)
on conflict (id) do update set public = false;

drop policy if exists murekkep_files_owner on storage.objects;
drop policy if exists murekkep_files_read on storage.objects;
drop policy if exists murekkep_files_write on storage.objects;
drop policy if exists murekkep_files_update on storage.objects;
drop policy if exists murekkep_files_delete on storage.objects;

create policy murekkep_files_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'murekkep-files'
    and exists (
      select 1 from public.attachments a
      where a.id = storage.objects.name and a.owner_sub = auth.uid()
    )
  );

create policy murekkep_files_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'murekkep-files');

create policy murekkep_files_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'murekkep-files'
    and exists (
      select 1 from public.attachments a
      where a.id = storage.objects.name and a.owner_sub = auth.uid()
    )
  )
  with check (bucket_id = 'murekkep-files');

create policy murekkep_files_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'murekkep-files'
    and exists (
      select 1 from public.attachments a
      where a.id = storage.objects.name and a.owner_sub = auth.uid()
    )
  );

-- ------------------------------------------------------------
-- 7) Canlı senkronizasyon (Realtime)
-- ------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['notes', 'notebooks', 'blocks', 'attachments', 'user_prefs'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

-- ------------------------------------------------------------
-- 8) Tablo izinleri (RLS tek başına yetmez)
--    Tablolar varsayılan roller dışında bir rolle oluşturulduysa
--    "permission denied for table notes" hatası çıkar; bu blok
--    izinleri tamamlar. RLS yine her satırı sahibine kısıtlar.
-- ------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public
  to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated, service_role;

-- ------------------------------------------------------------
-- 9) Hesabı silme: yalnızca hesabın sahibi çağırabilir.
--    auth.users satırı silinince bütün tablolar cascade ile boşalır.
-- ------------------------------------------------------------
create or replace function public.delete_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_account() from public;
revoke all on function public.delete_account() from anon;
grant execute on function public.delete_account() to authenticated;
