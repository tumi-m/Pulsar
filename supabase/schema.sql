-- Pulsar — Music Discovery Agent
-- Supabase / PostgreSQL schema
--
-- For a new project and for one that is behind: paste the whole file into the
-- SQL editor and run it. It adds what is missing and keeps every row, however
-- often it is run.

create extension if not exists "uuid-ossp";

-- ─────────────────────────────────────────────
-- releases table
-- ─────────────────────────────────────────────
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
  created_at    timestamptz default now(),

  unique (artist, title)
);

-- ─────────────────────────────────────────────
-- agent_runs table — audit log of every run
-- ─────────────────────────────────────────────
create table if not exists agent_runs (
  id               uuid primary key default uuid_generate_v4(),
  run_at           timestamptz default now(),
  releases_found   integer default 0,
  releases_saved   integer default 0,
  errors           text[] default '{}',
  duration_ms      integer,
  success          boolean default false
);

-- ─────────────────────────────────────────────
-- Row-level security
-- ─────────────────────────────────────────────
alter table releases enable row level security;
alter table agent_runs enable row level security;

-- Anyone can read releases
drop policy if exists "releases_public_read" on releases;
create policy "releases_public_read"
  on releases for select
  using (true);

-- Only service role can insert/update (agent uses service key)
drop policy if exists "releases_service_write" on releases;
create policy "releases_service_write"
  on releases for insert
  with check (auth.role() = 'service_role');

drop policy if exists "releases_service_update" on releases;
create policy "releases_service_update"
  on releases for update
  using (auth.role() = 'service_role');

-- agent_runs: service role only
drop policy if exists "agent_runs_service_all" on agent_runs;
create policy "agent_runs_service_all"
  on agent_runs for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

-- ─────────────────────────────────────────────
-- Indexes
-- ─────────────────────────────────────────────
create index if not exists releases_date_idx  on releases (release_date desc);
create index if not exists releases_mood_idx  on releases (mood);
create index if not exists releases_type_idx  on releases (type);
create index if not exists releases_artist_idx on releases (artist text_pattern_ops);

-- ─────────────────────────────────────────────
-- User collections — cross-device sync
--
-- The app stores crates/favorites in localStorage as an offline-first cache;
-- these tables are the durable mirror so a signed-in user keeps their
-- collection across devices. Releases are content-addressed (artist+title),
-- so each row stores the full release snapshot as jsonb — no FK to the
-- releases table (a user's crate can hold releases not yet ingested, and
-- ingest must never break a stored reference).
--
-- Auth uses Supabase's built-in auth.users (magic link / anonymous).
-- ─────────────────────────────────────────────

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
  release    jsonb not null,            -- full Release snapshot
  -- A real column for the release id, so both the unique constraint and
  -- PostgREST's on_conflict can name it (neither accepts a JSON expression).
  release_id text generated always as (release->>'id') stored,
  added_at   timestamptz default now(),
  unique (crate_id, release_id)         -- one copy of a release per crate
);

create table if not exists favorites (
  id         uuid primary key default uuid_generate_v4(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  release    jsonb not null,            -- full Release snapshot
  release_id text generated always as (release->>'id') stored,
  added_at   timestamptz default now(),
  unique (user_id, release_id)
);

create table if not exists listen_history (
  id         uuid primary key default uuid_generate_v4(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  release    jsonb not null,
  played_at  timestamptz default now()
);

alter table crates         enable row level security;
alter table crate_items    enable row level security;
alter table favorites      enable row level security;
alter table listen_history enable row level security;

-- Users see and manage ONLY their own rows.
drop policy if exists "crates_owner_all" on crates;
create policy "crates_owner_all"      on crates         for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "crate_items_owner_all" on crate_items;
create policy "crate_items_owner_all" on crate_items    for all
  using (exists (select 1 from crates c where c.id = crate_id and c.user_id = auth.uid()))
  with check (exists (select 1 from crates c where c.id = crate_id and c.user_id = auth.uid()));
drop policy if exists "favorites_owner_all" on favorites;
create policy "favorites_owner_all"   on favorites      for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "listen_owner_all" on listen_history;
create policy "listen_owner_all"      on listen_history for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists crates_user_idx        on crates (user_id);
create index if not exists crate_items_crate_idx  on crate_items (crate_id);
create index if not exists favorites_user_idx     on favorites (user_id);
create index if not exists listen_history_user_idx on listen_history (user_id, played_at desc);

-- ─────────────────────────────────────────────
-- No seed data — the catalog is populated exclusively by the daily ingest
-- agent (agent/ingest.ts → npm run ingest), so every row is a real release
-- with real streaming links. The old placeholder seed rows (fake
-- ".../placeholder1" links) were removed; if they already exist in your DB,
-- drop them once:
--   delete from releases where artwork_url like '%placeholder%';
-- ─────────────────────────────────────────────

-- ─────────────────────────────────────────────
-- Migrations for databases created before a column existed.
-- `create table if not exists` above is a no-op on an existing database, so a
-- new column has to be added explicitly or every write silently drops it.
-- ─────────────────────────────────────────────
alter table releases add column if not exists boomplay text;

-- Migration 0004_collection_conflict_keys.sql: hearts and crates made before
-- they had a column to be recognised by. Where the same record is in twice, the
-- newer one stays.
alter table favorites   add column if not exists release_id text generated always as (release->>'id') stored;
alter table crate_items add column if not exists release_id text generated always as (release->>'id') stored;
do $$
begin
  if not exists (select 1 from pg_constraint where conname in ('favorites_user_release_key', 'favorites_user_id_release_id_key')) then
    delete from favorites f using favorites keeper
      where f.user_id = keeper.user_id and f.release_id = keeper.release_id
        and (f.added_at, f.id) < (keeper.added_at, keeper.id);
    alter table favorites add constraint favorites_user_release_key unique (user_id, release_id);
  end if;
  if not exists (select 1 from pg_constraint where conname in ('crate_items_crate_release_key', 'crate_items_crate_id_release_id_key')) then
    delete from crate_items i using crate_items keeper
      where i.crate_id = keeper.crate_id and i.release_id = keeper.release_id
        and (i.added_at, i.id) < (keeper.added_at, keeper.id);
    alter table crate_items add constraint crate_items_crate_release_key unique (crate_id, release_id);
  end if;
end $$;

-- ─────────────────────────────────────────────
-- Quests (migration 0005_quests.sql; docs/quests.md)
--
-- daily_quests: one AI-written quest per UTC day, the same for everyone.
-- Written ahead by the daily job (npm run quests:daily) and by
-- /api/quests/daily, with the service-role key; readable by anyone. The
-- first quest stored for a day stays.
--
-- quest_progress: a signed-in listener's quests and progress, mirrored from
-- localStorage by lib/quests/sync.ts. The quest is stored whole as jsonb.
-- Owner-only, like favorites.
-- ─────────────────────────────────────────────
create table if not exists daily_quests (
  day        date primary key,
  quest      jsonb not null,
  created_at timestamptz default now()
);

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

alter table daily_quests   enable row level security;
alter table quest_progress enable row level security;

-- Drop-then-create so this section can be re-run on its own.
drop policy if exists "daily_quests_public_read"     on daily_quests;
drop policy if exists "daily_quests_service_insert"  on daily_quests;
drop policy if exists "daily_quests_service_update"  on daily_quests;
create policy "daily_quests_public_read"    on daily_quests for select using (true);
create policy "daily_quests_service_insert" on daily_quests for insert with check (auth.role() = 'service_role');
create policy "daily_quests_service_update" on daily_quests for update
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

drop policy if exists "quest_progress_owner_select" on quest_progress;
drop policy if exists "quest_progress_owner_insert" on quest_progress;
drop policy if exists "quest_progress_owner_update" on quest_progress;
drop policy if exists "quest_progress_owner_delete" on quest_progress;
create policy "quest_progress_owner_select" on quest_progress for select using (auth.uid() = user_id);
create policy "quest_progress_owner_insert" on quest_progress for insert with check (auth.uid() = user_id);
create policy "quest_progress_owner_update" on quest_progress for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "quest_progress_owner_delete" on quest_progress for delete using (auth.uid() = user_id);

create index if not exists quest_progress_user_updated_idx on quest_progress (user_id, updated_at desc);
