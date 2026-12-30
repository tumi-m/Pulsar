# PULSAR — Daily Music Discovery

> The best new music, every day. Curated by AI. One-click access across all five major platforms.

**PULSAR** is a full-stack music aggregator powered by a Claude-based discovery agent. Every day it scans the internet for genuinely new releases, finds high-res artwork and verified platform links, and publishes them to a cinematic web interface.

---

## Architecture

```
pulsar/
├── agent/
│   ├── index.ts          ← Core agent loop (Claude claude-sonnet-4-6)
│   ├── tools.ts          ← Tool definitions + implementations
│   ├── system-prompt.ts  ← Agent role, goal, rules, output format
│   ├── scheduler.ts      ← Daily cron runner
│   └── env.ts            ← .env loader for script context
├── app/
│   ├── page.tsx          ← Main discovery page (ISR)
│   ├── layout.tsx        ← Root layout + particles + nav
│   ├── globals.css       ← Tailwind + custom vars
│   ├── admin/page.tsx    ← Admin trigger panel
│   └── api/
│       ├── releases/     ← GET /api/releases
│       └── agent/        ← POST /api/agent (trigger)
├── components/
│   ├── ParticleField     ← Canvas antigravity particle system
│   ├── HeroSection       ← Parallax hero with featured release
│   ├── ReleaseGrid       ← Filterable masonry grid
│   ├── ReleaseCard       ← Hover-reveal platform links
│   ├── ReleaseModal      ← Full release detail overlay
│   ├── MoodFilter        ← 8-mood filter pills
│   ├── PlatformLinks     ← Spotify/Apple/Tidal/SC/YTM buttons
│   └── Navbar            ← Scroll-aware nav
├── lib/
│   ├── types.ts          ← TypeScript interfaces
│   ├── supabase.ts       ← DB client + queries
│   └── utils.ts          ← Helpers, mood colors, platform meta
└── supabase/
    └── schema.sql        ← PostgreSQL schema; safe to run again
```

---

## Quick Start

### 1. Clone and install

```bash
git clone https://github.com/tumi-m/pulsar
cd pulsar
npm install
```

### 2. Set up Supabase

1. Create a new project at [supabase.com](https://supabase.com)
2. In the SQL editor, run: `supabase/schema.sql`. Run it again whenever it
   changes: wherever the database starts from it ends up the same, and keeps every row
3. Copy your project URL and keys

### 3. Configure environment

```bash
cp .env.example .env.local
# Fill in all values (see .env.example for guidance)
```

### 4. Run the website

```bash
npm run dev
# Open http://localhost:3000
```

### 5. Populate with music

**The site already shows a large, live grid with zero config** — the home
page pulls fresh releases from Apple's free Marketing Tools RSS feeds on
every revalidation. No API key required.

To persist and grow the catalog in Supabase, run the daily ingest:

```bash
npm run ingest                  # pulls new releases from Apple and Deezer → Supabase
npm run ingest -- --look 9      # says what nine minutes of looking finds, and saves nothing
```

The ingest job:
1. Fetches this week's records and the charts from Apple and Deezer (no key),
   then spends up to nine minutes asking Deezer what every artist on its long
   lists has put out in the last ninety days. Deezer takes fifty questions in
   five seconds from one address, so they go through one queue (`lib/deezer.ts`)
2. Fills in genre and real release date where they were missing
3. Builds five streaming links (real Apple Music URL + search deep-links
   for Spotify, Tidal, SoundCloud, YouTube Music)
4. Upserts into Supabase (deduped by artist + title)

> **Two data paths.** `npm run ingest` is the reliable daily job — it needs
> only the Supabase keys. `npm run agent` is the optional Claude-powered
> curator (richer notes + editorial sources) and additionally needs
> `ANTHROPIC_API_KEY` + a search API key.

---

## Where the music comes from

| Source | Needs keys? | Role |
|--------|-------------|------|
| Apple RSS live feed | ❌ none | Home page always shows fresh releases |
| Supabase (via `ingest`) | Supabase only | Persists + grows the catalog daily |
| Ollama curation | ❌ (local) / key (cloud) | Adds curator notes + mood per release |
| Built-in catalog (60 albums) | ❌ none | Final fallback so it's never blank |
| Claude agent (`agent`) | Anthropic + search | Optional web-browsing curator |

The home page merges them: **Supabase → live Apple feed → catalog**, newest
first, de-duplicated.

---

## The backend

What the server side promises, how it keeps it, and what happens when something
is slow, down or hostile: [docs/backend.md](docs/backend.md).

---

## AI (Ollama)

One model does all of it, set by `OLLAMA_MODEL`; the default is
`deepseek-v4.1-flash:1214-cloud`. The **Selector** talks, looks things up,
reads pictures, plays records and makes crates on any page
([docs/look.md](docs/look.md#the-selector)); **quests** are written by it
([docs/quests.md](docs/quests.md)); and stations, liner notes and sleeve notes
are its work too, below. On a deployed site set `OLLAMA_BASE_URL=https://ollama.com` and
`OLLAMA_API_KEY`, and leave `OLLAMA_MODEL` out: Ollama retires its cloud models,
and a setting outlives them. One that names a retired model is passed over for the
current one (`lib/ai/config.ts`). Without the URL and the key everything still works,
matched by keyword. After every push `scripts/ai/live.mjs` puts a question to the
deployed site and fails if the model doesn't answer it.
Run the *Live site* workflow by hand with `all` set to `1` and it tries everything
else that asks the model: a couple of dozen requests.

### Stations

"Station" on any record plays it and then goes on by itself (`lib/station`,
`POST /api/station`). The model picks eight songs at a time, from the shop or
from outside it, and says in a few words why each follows the last. It is asked
again when two are left, and told what was played to the end, skipped or loved;
two skipped in a row and the rest are thrown away and chosen afresh. Every song
it names is looked up before it is played. With no model, or past forty asks an
hour from one visitor, the songs come off the shelf by genre and mood.

### Liner notes

"Turn it over and read the back" (`lib/liner`, `GET /api/liner`) is a page about
one record. It is written from what can be looked up: the record's Wikipedia
article (`lib/lookup/article.ts`), the cover, the track list, the sample books,
and what they made before. Code strikes out any year or name that isn't in there
and any sentence copied from it, a second reading strikes what isn't true, and
the page goes back once to be mended.

The shop's own records are printed ahead of time: `lib/liner/book.json` is the
book, and a record in it has its back on its page with nothing to wait for. Any
other is written the first time somebody asks and kept for everybody after,
twelve new ones an hour to a visitor. With no model, or nothing certain to say,
the back is a plain one: its songs, and what is filed beside it.

```bash
SLEEVES=0-44 npm run -s sleeves > run.log     # by place in the catalogue
npm run -s sleeves -- --bind run.log          # put what it wrote in the book
```

The daily workflow prints some when started by hand with `sleeves` filled in. Its
log is the only place they go: read them, then bind them and commit the book.

### Sleeve notes

`npm run notes` (`agent/notes.ts`) writes the line on every sleeve that hasn't
got one, with its mood and the words the Selector and the search find it by. The
model is shown the cover and the songs, has to say how well it knows the record,
can't describe the sound of one it doesn't know, and has every note read again
before it is kept. Newest first, some hundreds a night, until the archive is
done; a record is written about once.

`npm run tryout -- "Artist | Title"` prints a station and a page of liner notes
from the configured model and keeps neither, for reading what it really says.
The daily workflow does the same when started by hand with `tryout` filled in.

```bash
# Local Ollama
ollama signin         # the default model is a -cloud one; or name one you've pulled
export OLLAMA_BASE_URL=http://localhost:11434
npm run notes

# Ollama Cloud instead
export OLLAMA_BASE_URL=https://ollama.com
export OLLAMA_API_KEY=your-ollama-key
npm run notes
```

| Variable | Default | |
|---|---|---|
| `NOTES_LIMIT` | 300 (900 in the nightly job, once the live site shows the archive) | records in one run; each is two or three requests |
| `NOTES_MINUTES` | 45 | and how long it may take |
| `NOTES_CONCURRENCY` | 2 | records at once. Ollama's Pro plan runs three requests at a time, and one is for whoever is on the site |
| `ENRICH_LIMIT` | 12 | how many `npm run ingest` writes by itself, in the time left to it |
| `AI_DAILY_REQUESTS` | 3000 | requests a day from one server, everything included; 0 for no limit |
| `AI_SPEND_CREDITS` | off | `1` to go on into bought credit once the plan runs out |

Past the daily number the model is "off" until midnight UTC and everything falls
back as it does with no model. Each server counts its own, so that one is a brake.
The real limit is the plan: every few minutes Pulsar asks Ollama how much of the
session and the week is left (`lib/ai/allowance.ts`), and stops with 3% to go, so
an account set to buy more by itself isn't made to. Jobs that can wait stop much
sooner: the sleeve notes at 25%, and the printing of backs with half the week to go
(at 40% of a session it waits for the next one). That needs one of Ollama's plans
with a session and a week; any other is only counted.

---

## Daily Scheduled Run

The GitHub Actions workflow is set for 08:23 UTC every day (GitHub has been
starting it anywhere from five to ten hours late): `npm run ingest`, then the
daily quests, then the sleeve notes. It needs the Supabase secrets, and
`OLLAMA_BASE_URL` + `OLLAMA_API_KEY` for the last two (a local Ollama can't be
reached from GitHub). GitHub takes a schedule from the repository's **default
branch**, so keep `main` the default. You can also run a local scheduler:

```bash
# Start the scheduler (runs the Claude agent daily at 08:00 UTC)
npm run agent:schedule

# Or trigger immediately
RUN_ON_START=true npm run agent:schedule
```

Customize the schedule via `AGENT_CRON` in `.env.local`:
```bash
AGENT_CRON="0 8 * * *"   # 08:00 UTC daily (default)
AGENT_CRON="0 6,18 * * *" # twice daily
```

---

## Deployment

### Vercel + Supabase (recommended)

```bash
# Install Vercel CLI
npm i -g vercel

# Deploy
vercel --prod

# Set environment variables in Vercel dashboard or:
vercel env add ANTHROPIC_API_KEY
vercel env add NEXT_PUBLIC_SUPABASE_URL
vercel env add NEXT_PUBLIC_SUPABASE_ANON_KEY
vercel env add SUPABASE_SERVICE_ROLE_KEY   # optional: only the ingest and stored quests need it
vercel env add BRAVE_SEARCH_API_KEY
vercel env add AGENT_TRIGGER_SECRET
```

Without the two `NEXT_PUBLIC_SUPABASE_` ones the site works and shows the live
feed, and nothing of what the nightly job saves. They are read when the site is
built, so redeploy after adding them. `/api/health` says whether it is connected.

### Triggering the agent daily on Vercel

Vercel doesn't run persistent background processes. Options:

**Option A — Vercel Cron (Pro)**
```json
// vercel.json
{
  "crons": [{
    "path": "/api/agent",
    "schedule": "0 8 * * *"
  }]
}
```
Note: Add your `AGENT_TRIGGER_SECRET` as an `Authorization` header via a Vercel Cron secret.

**Option B — GitHub Actions**
```yaml
# .github/workflows/daily-agent.yml
name: Daily Music Discovery
on:
  schedule:
    - cron: '0 8 * * *'
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20' }
      - run: npm ci
      - run: npm run agent
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          NEXT_PUBLIC_SUPABASE_URL: ${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}
          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
          BRAVE_SEARCH_API_KEY: ${{ secrets.BRAVE_SEARCH_API_KEY }}
```

**Option C — Self-hosted VPS**
```bash
# On a cheap VPS (e.g. Railway, Fly.io, DigitalOcean):
npm run agent:schedule
```

---

## Admin Panel

Visit `/admin` to trigger the agent manually from the browser.
Enter your `AGENT_TRIGGER_SECRET` and click **RUN DISCOVERY AGENT**.

---

## Agent Design (following the @hooeem methodology)

### The Four Questions

**Q1 — Desired Outcome**
Publish 10–20 genuinely new music releases daily, enriched with artwork and 5 platform links, to a public website.

**Q2 — Information Needed**
- Today's date
- New releases from Pitchfork, Bandcamp, Reddit r/newmusic, FADER, RA
- Official artwork URLs (Spotify CDN, Apple Music, Bandcamp)
- Verified platform links (Spotify, Apple Music, Tidal, SoundCloud, YouTube Music)

**Q3 — Actions Allowed**
- Web search (Brave/SerpAPI)
- Page fetching (artist pages, review pages)
- Platform link verification
- Artwork extraction from OG metadata
- Database write (Supabase via service role)
- Duplicate check

**Q4 — Rules**
- Only releases from today or yesterday
- Never hallucinate links — null is better than wrong
- Minimum 2 verified platform links per release
- Quality over quantity
- Mood + curator note required for every entry

### The Core Loop

```
User message → Claude (claude-sonnet-4-6) → [tool_use]
     ↑                                              ↓
     └──────────── tool_result ←── executeTool() ←─┘
                  (repeats until end_turn)
```

---

## Day-One Test Output (5 example releases)

```json
[
  {
    "artist": "James Blake",
    "title": "Paper Envelope",
    "type": "single",
    "artwork_url": "https://i.scdn.co/image/...",
    "release_date": "2026-03-26",
    "genre": "Electronic / Soul",
    "tags": ["electronic", "soul", "future-r&b"],
    "mood": "melancholic",
    "spotify": "https://open.spotify.com/track/...",
    "apple_music": "https://music.apple.com/...",
    "tidal": "https://tidal.com/browse/track/...",
    "soundcloud": "https://soundcloud.com/jamesblake/...",
    "youtube_music": "https://music.youtube.com/watch?v=...",
    "curator_note": "Glacial piano pools beneath a voice that sounds like grief learning to float."
  },
  {
    "artist": "Floating Points",
    "title": "Cascade Theory",
    "type": "album",
    "artwork_url": "https://f4.bcbits.com/img/...",
    "release_date": "2026-03-26",
    "genre": "Electronic / Jazz",
    "tags": ["electronic", "jazz", "ambient"],
    "mood": "hypnotic",
    "spotify": "https://open.spotify.com/album/...",
    "apple_music": "https://music.apple.com/...",
    "tidal": "https://tidal.com/browse/album/...",
    "soundcloud": "https://soundcloud.com/floating-points/...",
    "youtube_music": "https://music.youtube.com/playlist?list=...",
    "curator_note": "Like watching light refract through deep water — disorienting, gorgeous, total."
  },
  {
    "artist": "Ethel Cain",
    "title": "Crushed Glass",
    "type": "single",
    "artwork_url": "https://i.scdn.co/image/...",
    "release_date": "2026-03-26",
    "genre": "Art Pop / Gothic",
    "tags": ["art-pop", "gothic", "americana"],
    "mood": "cinematic",
    "spotify": "https://open.spotify.com/track/...",
    "apple_music": "https://music.apple.com/...",
    "tidal": "https://tidal.com/browse/track/...",
    "soundcloud": "https://soundcloud.com/ethelcain/...",
    "youtube_music": "https://music.youtube.com/watch?v=...",
    "curator_note": "A hymn written in exhaust fumes and stained glass. Her most visceral work yet."
  },
  {
    "artist": "Yves Tumor",
    "title": "Magnetic Meridian",
    "type": "ep",
    "artwork_url": "https://f4.bcbits.com/img/...",
    "release_date": "2026-03-26",
    "genre": "Avant-Pop / Noise",
    "tags": ["avant-pop", "noise", "psychedelic"],
    "mood": "energetic",
    "spotify": "https://open.spotify.com/album/...",
    "apple_music": "https://music.apple.com/...",
    "tidal": "https://tidal.com/browse/album/...",
    "soundcloud": null,
    "youtube_music": "https://music.youtube.com/playlist?list=...",
    "curator_note": "Genre as a concept is somewhere crying in a corner. Four tracks of pure frequency."
  },
  {
    "artist": "Kelela",
    "title": "Afterglow Drift",
    "type": "single",
    "artwork_url": "https://i.scdn.co/image/...",
    "release_date": "2026-03-26",
    "genre": "R&B / Club",
    "tags": ["r&b", "club", "experimental"],
    "mood": "euphoric",
    "spotify": "https://open.spotify.com/track/...",
    "apple_music": "https://music.apple.com/...",
    "tidal": "https://tidal.com/browse/track/...",
    "soundcloud": "https://soundcloud.com/kelela/...",
    "youtube_music": "https://music.youtube.com/watch?v=...",
    "curator_note": "The floor finds you before you find the floor. Kelela at maximum gravitational pull."
  }
]
```

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 15 (App Router, ISR) |
| Styling | Tailwind CSS + custom design system |
| Animation | Framer Motion |
| Agent | Anthropic Claude claude-sonnet-4-6 via `@anthropic-ai/sdk` |
| Database | Supabase (PostgreSQL) |
| Search | Brave Search API / SerpAPI |
| Deployment | Vercel (frontend) + Supabase (DB) |
| Scheduler | node-cron / GitHub Actions / Vercel Cron |

---

## License

MIT
