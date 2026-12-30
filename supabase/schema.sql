-- Pulsar — the whole database.
--
-- Paste all of it into the Supabase SQL editor and run it: for a new project,
-- for one that is behind, and again whenever this file changes. Wherever the
-- database starts from, it ends up the same (test/db/schema.db.test.ts runs it
-- over every version there has been), and no record, heart or crate is lost.
--
-- What it promises, whatever the code in front of it does:
--   • a record is in the archive once, however its name is capitalised;
--   • a heart, a record in a crate and a quest are each there once a person;
--   • people reach only their own rows, and nobody but the nightly jobs writes
--     to the archive or the daily quests;
--   • every link is https, and no row, and no one person, can fill the disk.

create extension if not exists "uuid-ossp";
create extension if not exists pg_trgm;

-- ─────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────

-- The archive. The nightly ingest owns the facts (dates, links, sleeve, genre)
-- and the notes desk owns what somebody listened for (note, mood, tags).
create table if not exists releases (
  id            uuid primary key default uuid_generate_v4(),
  artist        text not null,
  title         text not null,
  type          text not null check (type in ('single', 'album', 'ep')),
  artwork_url   text not null,
  artwork_blur_hash text,
  release_date  date not null,
  genre         text,
  tags          text[] default '{}',
  mood          text check (mood in (
                  'euphoric', 'melancholic', 'energetic', 'ambient',
                  'raw', 'cinematic', 'hypnotic', 'tender'
                )),
  spotify       text,
  apple_music   text,
  tidal         text,
  soundcloud    text,
  youtube_music text,
  boomplay      text,
  curator_note  text,
  created_at    timestamptz default now()
);
alter table releases add column if not exists boomplay text;

-- One line for each night's run.
create table if not exists agent_runs (
  id               uuid primary key default uuid_generate_v4(),
  run_at           timestamptz default now(),
  releases_found   integer default 0,
  releases_saved   integer default 0,
  errors           text[] default '{}',
  duration_ms      integer,
  success          boolean default false
);

-- A signed-in listener's crates and hearts, the same on every device they have
-- (lib/sync.ts). Each keeps the record whole: a crate can hold one the archive
-- has never heard of, and the ingest must never be able to break a crate.
create table if not exists crates (
  id          uuid primary key default uuid_generate_v4(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null,
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);

create table if not exists crate_items (
  id         uuid primary key default uuid_generate_v4(),
  crate_id   uuid not null references crates (id) on delete cascade,
  release    jsonb not null,
  added_at   timestamptz default now()
);

create table if not exists favorites (
  id         uuid primary key default uuid_generate_v4(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  release    jsonb not null,
  added_at   timestamptz default now()
);

-- The record's id as a column of its own: neither a unique constraint nor
-- PostgREST's on_conflict can name something inside a jsonb.
alter table favorites   add column if not exists release_id text generated always as (release->>'id') stored;
alter table crate_items add column if not exists release_id text generated always as (release->>'id') stored;

-- Nothing writes here any more: it kept every play, and nothing ever read it.
-- What is in it is its owner's to read and to delete.
create table if not exists listen_history (
  id         uuid primary key default uuid_generate_v4(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  release    jsonb not null,
  played_at  timestamptz default now()
);

-- One quest a day, the same for everybody. The first one written stays.
create table if not exists daily_quests (
  day        date primary key,
  quest      jsonb not null,
  created_at timestamptz default now()
);

-- A listener's quests and how far they got (lib/quests/sync.ts). updated_at is
-- how one device knows that another has written since it looked.
create table if not exists quest_progress (
  id           uuid primary key default uuid_generate_v4(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  quest_id     text not null,
  quest        jsonb not null,
  progress     jsonb not null,
  completed_at timestamptz,
  updated_at   timestamptz default now(),
  unique (user_id, quest_id)
);

-- Rows that had to make way for a rule below, whole, in case they are wanted.
-- Nobody reaches it through the API.
create table if not exists set_aside (
  id         bigint generated always as identity primary key,
  from_table text not null,
  held       jsonb not null,
  at         timestamptz not null default now()
);

-- ─────────────────────────────────────────────
-- Each thing once
-- ─────────────────────────────────────────────

-- "The Beatles" and "the beatles" are one band. The oldest row stays, and any
-- other of the same name is set aside, not deleted. One that doesn't say when it
-- was made is from before that was asked, and counts as the oldest.
do $$
begin
  if to_regclass('releases_artist_title_lower_uidx') is null then
    with extra as (
      delete from releases r using releases keeper
      where lower(r.artist) = lower(keeper.artist) and lower(r.title) = lower(keeper.title)
        and (coalesce(keeper.created_at, '-infinity'), keeper.id) < (coalesce(r.created_at, '-infinity'), r.id)
      returning r.id, to_jsonb(r) as held
    )
    insert into set_aside (from_table, held) select distinct on (id) 'releases', held from extra;
    create unique index releases_artist_title_lower_uidx on releases (lower(artist), lower(title));
  end if;
end $$;
alter table releases drop constraint if exists releases_artist_title_key;

-- The same record in one person's hearts twice is one heart; the newer stays.
-- The names differ by how old the database is, and end up the same.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'favorites_user_release_key') then
    if exists (select 1 from pg_constraint where conname = 'favorites_user_id_release_id_key') then
      alter table favorites rename constraint favorites_user_id_release_id_key to favorites_user_release_key;
    else
      delete from favorites f using favorites keeper
        where f.user_id = keeper.user_id and f.release_id = keeper.release_id and (coalesce(f.added_at, '-infinity'), f.id) < (coalesce(keeper.added_at, '-infinity'), keeper.id);
      alter table favorites add constraint favorites_user_release_key unique (user_id, release_id);
    end if;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crate_items_crate_release_key') then
    if exists (select 1 from pg_constraint where conname = 'crate_items_crate_id_release_id_key') then
      alter table crate_items rename constraint crate_items_crate_id_release_id_key to crate_items_crate_release_key;
    else
      delete from crate_items i using crate_items keeper
        where i.crate_id = keeper.crate_id and i.release_id = keeper.release_id and (coalesce(i.added_at, '-infinity'), i.id) < (coalesce(keeper.added_at, '-infinity'), keeper.id);
      alter table crate_items add constraint crate_items_crate_release_key unique (crate_id, release_id);
    end if;
  end if;
end $$;
alter table favorites   drop constraint if exists favorites_user_id_release_id_key;
alter table crate_items drop constraint if exists crate_items_crate_id_release_id_key;

-- ─────────────────────────────────────────────
-- What a row may hold
--
-- A rule goes on without looking at the rows already there, and then looks. If
-- some of them break it the rest of this file still runs: it says so, and the
-- rule holds for everything written from now on.
-- ─────────────────────────────────────────────
do $$
declare
  c record;
begin
  for c in select * from (values
    ('releases',       'releases_artwork_https_chk',     $r$artwork_url ~ '^https://'$r$),
    ('releases',       'releases_spotify_https_chk',     $r$spotify is null or spotify ~ '^https://'$r$),
    ('releases',       'releases_apple_https_chk',       $r$apple_music is null or apple_music ~ '^https://'$r$),
    ('releases',       'releases_tidal_https_chk',       $r$tidal is null or tidal ~ '^https://'$r$),
    ('releases',       'releases_sc_https_chk',          $r$soundcloud is null or soundcloud ~ '^https://'$r$),
    ('releases',       'releases_ytm_https_chk',         $r$youtube_music is null or youtube_music ~ '^https://'$r$),
    ('releases',       'releases_bp_https_chk',          $r$boomplay is null or boomplay ~ '^https://'$r$),
    ('releases',       'releases_release_date_sane_chk', $r$release_date between '1900-01-01' and '2100-12-31'$r$),
    ('releases',       'releases_artist_len_chk',        $r$char_length(artist) between 1 and 200$r$),
    ('releases',       'releases_title_len_chk',         $r$char_length(title) between 1 and 300$r$),
    ('releases',       'releases_curator_note_len_chk',  $r$curator_note is null or char_length(curator_note) <= 600$r$),
    ('releases',       'releases_genre_len_chk',         $r$genre is null or char_length(genre) <= 80$r$),
    -- A record is about a kilobyte. Eight is room for a long one, and no room for anything else.
    ('favorites',      'favorites_release_chk',          $r$jsonb_typeof(release) = 'object' and coalesce(char_length(release->>'id'), 0) between 1 and 300 and octet_length(release::text) <= 8192$r$),
    ('crate_items',    'crate_items_release_chk',        $r$jsonb_typeof(release) = 'object' and coalesce(char_length(release->>'id'), 0) between 1 and 300 and octet_length(release::text) <= 8192$r$),
    ('crates',         'crates_name_len_chk',            $r$char_length(name) <= 200$r$),
    ('quest_progress', 'quest_progress_size_chk',        $r$char_length(quest_id) between 1 and 200 and octet_length(quest::text) <= 32768 and octet_length(progress::text) <= 32768$r$)
  ) as t (tab, name, rule) loop
    if not exists (select 1 from pg_constraint where conname = c.name and conrelid = to_regclass(c.tab)) then
      execute format('alter table %I add constraint %I check (%s) not valid', c.tab, c.name, c.rule);
    end if;
    if exists (select 1 from pg_constraint where conname = c.name and conrelid = to_regclass(c.tab) and not convalidated) then
      begin
        execute format('alter table %I validate constraint %I', c.tab, c.name);
      exception when check_violation then
        raise warning 'Some rows of % are older than the rule %, and break it. They stay as they are until they are put right.', c.tab, c.name;
      end;
    end if;
  end loop;
end $$;

-- Anybody can make an account, so an account has an end to it: so many rows, and
-- so many bytes as they are stored. A record is about a kilobyte, and a browser
-- keeps a hundred badges: nobody using the site will ever meet these. One count
-- at a time for each person, or two requests at once would each see the room that
-- is left and both take it. Whoever waited then counts what the other one wrote.
create or replace function pulsar_has_room() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  whose uuid[];
  who   uuid;
  n     bigint;
  size  bigint := 0;
begin
  if tg_table_name = 'crate_items' then
    select array_agg(distinct c.user_id order by c.user_id) into whose from added a join public.crates c on c.id = a.crate_id;
  else
    select array_agg(distinct user_id order by user_id) into whose from added;
  end if;
  foreach who in array coalesce(whose, '{}') loop
    perform pg_advisory_xact_lock(hashtextextended(tg_table_name::text || who::text, 0));
    case tg_table_name
      when 'favorites' then
        select count(*), sum(pg_column_size(release)) into n, size from public.favorites where user_id = who;
      when 'crate_items' then
        select count(*), sum(pg_column_size(i.release)) into n, size from public.crates c join public.crate_items i on i.crate_id = c.id where c.user_id = who;
      when 'quest_progress' then
        select count(*), sum(pg_column_size(quest) + pg_column_size(progress)) into n, size from public.quest_progress where user_id = who;
      when 'crates' then
        select count(*) into n from public.crates where user_id = who;
    end case;
    if n > tg_argv[0]::int or size > tg_argv[1]::bigint * 1048576 then
      raise exception 'That is more than one account can hold.' using errcode = 'program_limit_exceeded';
    end if;
  end loop;
  return null;
end $$;
revoke all on function pulsar_has_room() from public, anon, authenticated;

-- Rows, and megabytes. A row that is changed can grow, so that is counted too.
do $$
declare
  t record;
begin
  for t in select * from (values
    ('favorites',      '5000', '10'),
    ('crates',         '500',  '1'),
    ('crate_items',    '5000', '10'),
    ('quest_progress', '2000', '10')
  ) as v (tab, most, mb) loop
    execute format('create or replace trigger %I after insert on %I referencing new table as added for each statement execute function pulsar_has_room(%L, %L)', t.tab || '_room', t.tab, t.most, t.mb);
    if t.tab <> 'crates' then
      execute format('create or replace trigger %I after update on %I referencing new table as added for each statement execute function pulsar_has_room(%L, %L)', t.tab || '_room_grown', t.tab, t.most, t.mb);
    end if;
  end loop;
end $$;

-- ─────────────────────────────────────────────
-- Who may do what
--
-- Two locks on every door. A grant says which kind of thing a role may do at
-- all; a policy says to which rows. The nightly jobs use the service role,
-- which policies don't apply to. (select auth.uid()) is asked once a query and
-- not once a row.
-- ─────────────────────────────────────────────
alter table releases       enable row level security;
alter table agent_runs     enable row level security;
alter table crates         enable row level security;
alter table crate_items    enable row level security;
alter table favorites      enable row level security;
alter table listen_history enable row level security;
alter table daily_quests   enable row level security;
alter table quest_progress enable row level security;
alter table set_aside      enable row level security;

-- Only ours: a policy somebody added by hand for something of their own stays.
do $$
declare
  p record;
begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public' and policyname in (
    'releases_public_read', 'releases_service_write', 'releases_service_update', 'agent_runs_service_all',
    'crates_owner_all', 'crate_items_owner_all', 'favorites_owner_all',
    'listen_owner_all', 'listen_owner_select', 'listen_owner_delete',
    'daily_quests_public_read', 'daily_quests_service_insert', 'daily_quests_service_update',
    'quest_progress_owner_select', 'quest_progress_owner_insert', 'quest_progress_owner_update', 'quest_progress_owner_delete', 'quest_progress_owner_all'
  ) loop
    execute format('drop policy %I on %I', p.policyname, p.tablename);
  end loop;
end $$;

create policy "releases_public_read"     on releases     for select to anon, authenticated using (true);
create policy "daily_quests_public_read" on daily_quests for select to anon, authenticated using (true);

create policy "crates_owner_all"         on crates         for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "favorites_owner_all"      on favorites      for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "quest_progress_owner_all" on quest_progress for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "crate_items_owner_all"    on crate_items    for all to authenticated
  using (exists (select 1 from crates c where c.id = crate_id and c.user_id = (select auth.uid())))
  with check (exists (select 1 from crates c where c.id = crate_id and c.user_id = (select auth.uid())));
create policy "listen_owner_select"      on listen_history for select to authenticated using ((select auth.uid()) = user_id);
create policy "listen_owner_delete"      on listen_history for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on releases, agent_runs, crates, crate_items, favorites, listen_history, daily_quests, quest_progress, set_aside from anon, authenticated;
grant select on releases, daily_quests to anon, authenticated;
grant select, insert, update, delete on crates, crate_items, favorites, quest_progress to authenticated;
grant select, delete on listen_history to authenticated;
grant all on releases, agent_runs, crates, crate_items, favorites, listen_history, daily_quests, quest_progress, set_aside to service_role;

-- ─────────────────────────────────────────────
-- Indexes: one for each question that is asked, and no others
-- ─────────────────────────────────────────────

-- The wall: newest first (getReleases).
create index if not exists releases_date_created_idx on releases (release_date desc, created_at desc);
-- Search: a word anywhere in a name (searchReleases), and one record by its name (saveRelease).
create index if not exists releases_artist_trgm_idx on releases using gin (artist gin_trgm_ops);
create index if not exists releases_title_trgm_idx  on releases using gin (title gin_trgm_ops);
create index if not exists releases_genre_trgm_idx  on releases using gin (genre gin_trgm_ops);
-- A collection, newest first, a page at a time (lib/sync.ts).
create index if not exists favorites_user_added_idx on favorites (user_id, added_at desc);
create index if not exists crates_user_idx          on crates (user_id);

-- Never used, or the front half of another one. Each is something more to keep up to date on every write.
drop index if exists releases_date_idx, releases_mood_idx, releases_type_idx, releases_genre_idx, releases_artist_idx,
  crate_items_crate_idx, favorites_user_idx, listen_history_user_idx, quest_progress_user_updated_idx;
create index if not exists listen_history_user_idx on listen_history (user_id);

-- PostgREST keeps its own copy of all this until it is told.
notify pgrst, 'reload schema';
