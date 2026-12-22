-- Pulsar — migration 0005: quests.
--
-- Two tables for AI-written listening quests (docs/quests.md).
--
-- daily_quests: one quest per UTC day, the same for everyone. The daily job
-- (npm run quests:daily) writes today's and tomorrow's ahead of time with
-- the service-role key, and /api/quests/daily stores one it had to generate
-- itself, so every server instance serves the same quest. Anyone may read;
-- only the service role writes. The first quest stored for a day stays:
-- writers insert with ON CONFLICT (day) DO NOTHING.
--
-- quest_progress: a signed-in listener's quests and how far they got,
-- mirrored from localStorage by lib/quests/sync.ts so progress follows them
-- across devices. The quest is stored whole as jsonb — a personal quest
-- exists nowhere else, and a daily's row may be gone by the time a listener
-- syncs an old one. Owner-only, like favorites.
--
-- Without this migration quests still work: the app keeps progress in
-- localStorage and the daily route serves what it generates (or its
-- deterministic template) instead of a stored quest.
--
-- Safe to re-run. Run in the Supabase SQL editor (or `supabase db push`).

create extension if not exists "uuid-ossp";

-- ── daily_quests ─────────────────────────────────────────────────────
create table if not exists daily_quests (
  day        date primary key,
  quest      jsonb not null,
  created_at timestamptz default now()
);

alter table daily_quests enable row level security;

drop policy if exists "daily_quests_public_read" on daily_quests;
create policy "daily_quests_public_read"
  on daily_quests for select
  using (true);

drop policy if exists "daily_quests_service_insert" on daily_quests;
create policy "daily_quests_service_insert"
  on daily_quests for insert
  with check (auth.role() = 'service_role');

drop policy if exists "daily_quests_service_update" on daily_quests;
create policy "daily_quests_service_update"
  on daily_quests for update
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

-- ── quest_progress ───────────────────────────────────────────────────
create table if not exists quest_progress (
  id           uuid primary key default uuid_generate_v4(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  quest_id     text not null,              -- "daily-2026-12-15-<content hash>" or "p-<hex>"
  quest        jsonb not null,             -- the full Quest snapshot
  progress     jsonb not null,             -- QuestProgress
  completed_at timestamptz,
  updated_at   timestamptz default now(),
  -- One row per quest per listener; also the sync client's on_conflict key.
  unique (user_id, quest_id)
);

alter table quest_progress enable row level security;

-- Listeners see and manage ONLY their own rows.
drop policy if exists "quest_progress_owner_select" on quest_progress;
create policy "quest_progress_owner_select"
  on quest_progress for select
  using (auth.uid() = user_id);

drop policy if exists "quest_progress_owner_insert" on quest_progress;
create policy "quest_progress_owner_insert"
  on quest_progress for insert
  with check (auth.uid() = user_id);

drop policy if exists "quest_progress_owner_update" on quest_progress;
create policy "quest_progress_owner_update"
  on quest_progress for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "quest_progress_owner_delete" on quest_progress;
create policy "quest_progress_owner_delete"
  on quest_progress for delete
  using (auth.uid() = user_id);

-- The unique key above already indexes user_id first; this serves
-- "newest first" when a device pulls a listener's quests.
create index if not exists quest_progress_user_updated_idx
  on quest_progress (user_id, updated_at desc);
