# Quests

AI-written listening quests. A **quest master** agent (DeepSeek-V4.1-Flash-1214
on Ollama Cloud) reads the whole shop at once (the catalogue with its notes,
the mixtapes and the sample book, `lib/dig/shop.ts`), looks up what isn't in
it with read-only tools, several in parallel, and submits a quest through a
`submit_quest` tool. A model with a small memory gets the searches instead of
the shop. The server validates every step against what the model was actually
shown, so a quest can only name records that exist: Pulsar's own, and at most
two found outside with `find_records`. The overnight job lets the model think
first. Progress is
**deterministic**: the app marks steps done from real events (a counted listen,
a crate add, a sample breakdown opened, an export). The model never judges
progress.

Quests work with no model configured: the fallback chain is
tool-calling agent → one JSON-only call with pre-gathered context → a
deterministic template quest.

## Contract

`lib/quests/types.ts` holds every shared type: `Quest`, `QuestStep` (7 kinds),
`QuestEvent`, `QuestProgress`, `TasteSummary`, the API response shapes and the
limits (`MIN_STEPS`…`TEXT_LIMITS`). `lib/events.ts` declares the app events the
engine listens to. `lib/ai/config.ts` is the only place that reads
`OLLAMA_BASE_URL` / `OLLAMA_API_KEY` / `OLLAMA_MODEL` (default
`deepseek-v4.1-flash:1214-cloud`).

## Modules

| Module | Side | Exports | Notes |
|---|---|---|---|
| `lib/ai/config.ts` | server | `DEFAULT_MODEL`, `aiConfig()`, `aiConfigured()` | env read at call time |
| `lib/ai/ollama.ts` | server | `chatJSON()`, `runToolLoop()`, `ToolSpec` | Ollama `/api/chat`; tool loop with parallel tool execution, budgets, deadline |
| `lib/quests/match.ts` | both | `songKey()`, `releaseMatchesFilter()`, `sameSong()` | lib/match normalisation; tiny, no catalogue import |
| `lib/quests/progress.ts` | both | `startProgress()`, `applyQuestEvent()`, `isQuestComplete()`, `stepProgressText()` | pure reducer |
| `lib/quests/validate.ts` | server | `validateQuestDraft()`, `QuestDraft` | checks a model draft against tool evidence + the catalogue; returns a `Quest` or errors |
| `lib/quests/templates.ts` | server | `templateQuest()` | deterministic fallback quest from the catalogue + sample graph, seeded by day/taste |
| `lib/quests/evidence.ts` | server | `Evidence` | what this run's tools returned; the validator's source of truth |
| `lib/quests/tools.ts` | server | `makeQuestTools()` → ToolSpec[] | read-only catalogue / sample-graph tools + `submit_quest`, built per run |
| `lib/quests/agent.ts` | server | `generateQuest({ kind, taste, day })`, `questHint()` | the quest master; runs the fallback chain |
| `lib/quests/daily-store.ts` | server | `readDailyQuest(day)`, `writeDailyQuest(quest)` | Supabase `daily_quests`, no-op without Supabase |
| `app/api/quests/daily` | server | `GET` → `DailyQuestResponse` | cached per UTC day |
| `app/api/quests/generate` | server | `POST {taste}` → `GenerateQuestResponse` | rate-limited personal quests |
| `app/api/quests/hint` | server | `POST {quest, stepId}` → `QuestHintResponse` | rate-limited |
| `agent/quests.ts` | script | `npm run quests:daily` | writes tomorrow's and today's daily quest |
| `lib/quests/store.ts` | client | `useQuests()`, `addQuest()`, `abandonQuest()`, `questEvent()` | localStorage `pulsar_quests_v1`; listens to the bus |
| `lib/quests/sync.ts` | client | `pushQuests()`, `pullQuests()` | Supabase `quest_progress`, signed-in only |
| `lib/quests/track.ts` | client | `trackedQuest()`, `doneCount()` | which quest the navbar's counter follows |
| `lib/quests/client.ts` | client | `requestQuest()`, `requestHint()`, `buildTaste()`, `filterPrompt()` | the panel's side of the API; never throws |
| `components/quests/QuestTracker` | client | the LCD counter in the navbar | in every page's first load; opens the panel |
| `components/quests/Quests` | client | the panel, the "step done" strip, the finished card | its own chunk, loaded by `LazyQuests` |
| `components/quests/quests.css` | client | the J-card, stamp, shelf and their motion | loaded with the panel |

## The interface

A quest is a cassette's J-card: paper, with a coloured spine that carries the
badge. A finished quest stays on the board as a stamped card until the listener
puts it on the shelf; then its spine flies there and stands with the others.
The badge itself is saved the moment the last step is done, so closing the tab
first loses nothing but the flight.

A step's key takes the listener to where the step gets done, from any page
(`lib/useAtHome`: the request waits while the home page loads):

| Step | Key |
|---|---|
| `listen` | plays the record in place, the quest's other unheard records queued behind it (`source: "quest"`) |
| `crate`, `favorite` | opens the album sheet, which has both keys |
| `listen_matching`, `crate_matching` | opens the Selector and asks it for matching records (`pulsar-ai-ask`) |
| `open_samples` | `/samples?artist=…&title=…` |
| `export` | opens the crate |

"Step done" shows in a strip above the transport on every page. It stays quiet
for progress that arrived from another device.

## Step kinds and the events that complete them

| Step | Done when | Event (lib/events) | Emitted by |
|---|---|---|---|
| `listen` | that record gets a counted listen | `pulsar-listen-counted` | PlayerProvider, when `LISTEN_AFTER_S` of real playback is reached — for everyone, not only signed-in users |
| `listen_matching` | `count` distinct counted listens match `filter` | `pulsar-listen-counted` | same |
| `crate` | that record is added to any crate | `pulsar-crate-added` | lib/collection `toggleInCrate` on add |
| `crate_matching` | `count` distinct matching records crated | `pulsar-crate-added` | same |
| `favorite` | that record is favourited | `pulsar-favorited` | lib/collection `toggleFavorite` on add |
| `open_samples` | that song's sample breakdown is shown | `pulsar-samples-viewed` | SamplePage when its subject is shown |
| `export` | any crate is exported | `pulsar-export-done` | FloatingDock (playlist built, CSV), ExportSheet (share card) |

Records match by normalised artist + title (`lib/quests/match.ts`), never by
id: catalogue ids are positional and shift.

## Supabase

In `supabase/schema.sql`:

- `daily_quests (day date primary key, quest jsonb not null, created_at timestamptz default now())`
  — readable by everyone, written by the service role (the daily job).
- `quest_progress (id uuid pk, user_id uuid references auth.users on delete cascade, quest_id text not null, quest jsonb not null, progress jsonb not null, completed_at timestamptz, updated_at timestamptz default now(), unique (user_id, quest_id))`
  — owner-only RLS, like `favorites`. A device writes a quest only over what it
  read (`updated_at`), so two at once can't undo each other, and a finished one
  stays finished.

## Safety

- Tool arguments from the model are validated (zod) before a tool runs; tool
  results are truncated before they go back to the model.
- A submitted quest is validated against the evidence of that run (the shop,
  if the model was given it, and what the tools returned): an unknown record, an impossible count or a malformed step is
  rejected and the errors go back to the model for one more try.
- A hint is given what the shop has checked about its record: the note, what
  it samples and at what time. The model is told to say nothing it isn't sure of.
- All quest text is plain text, length-capped, and rendered by React (escaped).
- Every route validates its input (zod 3), caps sizes, and is rate-limited.
- The model's key is server-only (`lib/ai/config.ts`).

## Verifying the model

`npm run ai:probe` sends a tiny tool-calling request to the configured Ollama
and reports whether the model returned tool calls, and how many in one turn.
Run it once with production credentials after changing `OLLAMA_MODEL`.
