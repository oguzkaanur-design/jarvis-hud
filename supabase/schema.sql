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
insert into storage.buckets (id, name, public, file_size_limit)
values ('murekkep-files', 'murekkep-files', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = 10485760;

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
  -- The object name is the attachment id. Requiring the owner's metadata row
  -- first stops stray objects and uploads made on someone else's behalf; the
  -- client writes that row before it uploads the bytes.
  with check (
    bucket_id = 'murekkep-files'
    and exists (
      select 1 from public.attachments a
      where a.id = storage.objects.name and a.owner_sub = auth.uid()
    )
  );

create policy murekkep_files_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'murekkep-files'
    and exists (
      select 1 from public.attachments a
      where a.id = storage.objects.name and a.owner_sub = auth.uid()
    )
  )
  with check (
    bucket_id = 'murekkep-files'
    and exists (
      select 1 from public.attachments a
      where a.id = storage.objects.name and a.owner_sub = auth.uid()
    )
  );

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

-- ------------------------------------------------------------
-- 10) Not senkronizasyonu: revision kontrolü ve yazma tek işlemde
--     İstemci notu okuyup ayrı bir upsert yapınca iki cihaz aynı revision'ı
--     görüp birbirinin değişikliğini ezebiliyordu. Burada karşılaştırma ile
--     yazma aynı transaction'da, not başına alınan kilit altında yapılır:
--     eski revision sunucudaki satırı asla değiştirmez, gerçek bir içerik
--     çakışması ayrı bir kopya olarak saklanır.
--     Sahip istemcinin gönderdiği değerden değil auth.uid()'den gelir; RLS
--     yürürlükte kalır (security invoker).
-- ------------------------------------------------------------
create or replace function public.sync_note(
  p_note jsonb,
  p_preserve_ink boolean default false,
  p_purge boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id text := p_note ->> 'id';
  v_rev bigint;
  v_deleted boolean;
  v_purge boolean := coalesce(p_purge, false);
  v_sync_time bigint;
  v_server_time bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_title text;
  v_body text;
  v_tags jsonb;
  v_ink jsonb;
  v_folder text;
  v_color text;
  v_template text;
  v_page_color text;
  v_pinned boolean;
  v_archived boolean;
  v_copy_id text;
  v_signature text;
  v_row public.notes%rowtype;
  v_previous public.notes%rowtype;
  v_copy public.notes%rowtype;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if v_id is null or v_id !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception 'invalid note id' using errcode = '22023';
  end if;

  -- The client validates the same shape; these casts must not be able to
  -- abort a whole sync round on a malformed field.
  v_rev := case
    when p_note ->> 'rev' ~ '^-?[0-9]{1,18}$' then (p_note ->> 'rev')::bigint
    else 0
  end;
  v_deleted := coalesce((p_note ->> 'deleted')::boolean, false);
  -- The client sends the time it started this sync. Stamping a row with the
  -- edit time instead would hide an offline edit from devices that synced
  -- between the edit and this request: their pull cursor is already past it.
  v_sync_time := case
    when p_note ->> 'synced_at' ~ '^[0-9]{1,15}$' then (p_note ->> 'synced_at')::bigint
    when p_note ->> 'updated_at' ~ '^[0-9]{1,15}$' then (p_note ->> 'updated_at')::bigint
    else v_server_time
  end;
  v_title := coalesce(p_note ->> 'title', '');
  v_body := coalesce(p_note ->> 'body', '');
  v_tags := case
    when jsonb_typeof(p_note -> 'tags') = 'array' then p_note -> 'tags'
    else '[]'::jsonb
  end;
  v_folder := coalesce(p_note ->> 'folder', '');
  v_color := coalesce(p_note ->> 'color', 'none');
  v_template := coalesce(p_note ->> 'template', 'blank');
  v_page_color := coalesce(p_note ->> 'page_color', 'default');
  v_pinned := coalesce((p_note ->> 'pinned')::boolean, false);
  v_archived := coalesce((p_note ->> 'archived')::boolean, false);

  -- One writer per note. The advisory lock also covers the first insert, where
  -- there is no row yet to lock; the row lock below makes the read the update
  -- is based on the current value.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || v_id, 0));

  select * into v_row
  from public.notes
  where id = v_id and owner_sub = v_uid
  for update;

  if not found then
    if v_deleted then
      -- Nothing to delete: the client keeps its local tombstone.
      return jsonb_build_object('status', 'missing');
    end if;
    insert into public.notes (
      id, owner_sub, title, body, tags, folder, color, ink, template,
      page_color, pinned, archived, deleted, rev, created_at, updated_at
    ) values (
      v_id, v_uid, v_title, v_body, v_tags, v_folder, v_color,
      case
        when jsonb_typeof(p_note -> 'ink') = 'array' then p_note -> 'ink'
        else '[]'::jsonb
      end,
      v_template, v_page_color, v_pinned, v_archived, false,
      least(greatest(v_rev, 1), 2147483647)::integer,
      least(
        coalesce(
          case
            when p_note ->> 'created_at' ~ '^[0-9]{1,15}$' then (p_note ->> 'created_at')::bigint
          end,
          v_sync_time
        ),
        v_sync_time
      ),
      greatest(v_sync_time, 1)
    )
    returning * into v_row;
    return jsonb_build_object('status', 'applied', 'note', to_jsonb(v_row), 'previous', null);
  end if;

  -- A text-only save leaves the drawing out; the stored one stays.
  v_ink := case
    when p_preserve_ink then coalesce(v_row.ink, '[]'::jsonb)
    when jsonb_typeof(p_note -> 'ink') = 'array' then p_note -> 'ink'
    else '[]'::jsonb
  end;

  -- Emptying the trash on this device must not erase a note another device
  -- restored after the snapshot this purge was based on. A purge that is
  -- newer than the server row (delete-then-empty before the delete synced)
  -- still goes through.
  if v_purge and v_deleted and not v_row.deleted and v_rev <= v_row.rev then
    return jsonb_build_object('status', 'stale', 'note', to_jsonb(v_row));
  end if;

  if v_rev <= v_row.rev and not (v_purge and v_deleted) then
    if v_row.title = v_title
       and v_row.body = v_body
       and coalesce(v_row.tags, '[]'::jsonb) = v_tags
       and v_row.folder = v_folder
       and v_row.color = v_color
       and coalesce(v_row.ink, '[]'::jsonb) = v_ink
       and v_row.template = v_template
       and v_row.page_color = v_page_color
       and v_row.pinned = v_pinned
       and v_row.archived = v_archived
       and v_row.deleted = v_deleted then
      -- The same edit arriving twice (a retry) is not a conflict.
      return jsonb_build_object('status', 'unchanged', 'note', to_jsonb(v_row));
    end if;

    if v_deleted then
      -- A delete that lost the race cannot erase a newer edit.
      return jsonb_build_object('status', 'stale', 'note', to_jsonb(v_row));
    end if;

    -- A real conflict: the server row stays and the rejected text becomes a
    -- note of its own. The id is derived from the content, so resending the
    -- same rejected edit finds the copy it already made.
    v_signature := jsonb_build_object(
      'title', v_title, 'body', v_body, 'tags', v_tags, 'folder', v_folder,
      'color', v_color, 'ink', v_ink, 'template', v_template,
      'page_color', v_page_color, 'pinned', v_pinned, 'archived', v_archived
    )::text;
    v_copy_id := 'conflict-' || substr(
      md5(v_uid::text || ':' || v_id || ':' || v_rev::text || ':' || v_signature),
      1,
      22
    );

    insert into public.notes (
      id, owner_sub, title, body, tags, folder, color, ink, template,
      page_color, pinned, archived, deleted, rev, created_at, updated_at
    ) values (
      v_copy_id, v_uid,
      left(coalesce(nullif(btrim(v_title), ''), 'Başlıksız not'), 300) || ' (çakışan kopya)',
      v_body, v_tags, v_folder, v_color, v_ink, v_template, v_page_color,
      false, false, false, 1, v_sync_time, v_sync_time
    )
    on conflict (id, owner_sub) do nothing
    returning * into v_copy;

    if v_copy.id is null then
      select * into v_copy
      from public.notes
      where id = v_copy_id and owner_sub = v_uid;
      return jsonb_build_object(
        'status', 'conflict',
        'note', to_jsonb(v_row),
        'copy', to_jsonb(v_copy),
        'duplicate', true
      );
    end if;
    return jsonb_build_object(
      'status', 'conflict',
      'note', to_jsonb(v_row),
      'copy', to_jsonb(v_copy)
    );
  end if;

  v_previous := v_row;
  update public.notes set
    title = v_title,
    body = v_body,
    tags = v_tags,
    folder = v_folder,
    color = v_color,
    ink = v_ink,
    template = v_template,
    page_color = v_page_color,
    pinned = v_pinned,
    archived = v_archived,
    deleted = v_deleted,
    rev = least(greatest(v_row.rev::bigint + 1, v_rev), 2147483647)::integer,
    updated_at = greatest(v_sync_time, v_row.updated_at + 1)
  where id = v_id and owner_sub = v_uid
  returning * into v_row;

  return jsonb_build_object(
    'status', 'applied',
    'note', to_jsonb(v_row),
    'previous', to_jsonb(v_previous)
  );
end;
$$;

-- A direct UPDATE (a backup restore, a cached old bundle) must not rewind a
-- note or overwrite newer content at an equal revision. sync_note always moves
-- the revision forward, so it never trips this guard.
create or replace function public.notes_revision_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.rev < old.rev
     or (
       new.rev = old.rev
       and (to_jsonb(new) - 'updated_at' - 'rev' - 'search')
           is distinct from
           (to_jsonb(old) - 'updated_at' - 'rev' - 'search')
     ) then
    -- This message reaches the user: a stale tab or a failed restore shows it
    -- in a toast. Keep it actionable Turkish; the technical detail belongs in
    -- the error detail, which the client does not render.
    raise exception 'Not başka bir cihazda değişti; sayfayı yenileyip yeniden dene.'
      using errcode = '40001',
            detail = format('note %s: revision %s cannot replace revision %s',
              new.id, new.rev, old.rev),
            hint = 'Notu yeniden yükleyip düzenlemeyi tekrar dene.';
  end if;
  return new;
end;
$$;

drop trigger if exists notes_revision_guard on public.notes;
create trigger notes_revision_guard
  before update on public.notes
  for each row execute function public.notes_revision_guard();

revoke all on function public.sync_note(jsonb, boolean, boolean) from public;
revoke all on function public.sync_note(jsonb, boolean, boolean) from anon;
grant execute on function public.sync_note(jsonb, boolean, boolean)
  to authenticated, service_role;
