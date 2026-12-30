# The backend

What Pulsar's server side promises, how it keeps the promise, and where it
doesn't. Written for whoever is woken up by it.

## The problem

Somebody presses a record. Pulsar has to play that song and not a karaoke
band's, put its own sleeve on it, say the year it came out and not the year of
the reissue, and name what it samples. It knows about 400 records and 200
samples itself. Everything else it has to ask of catalogues it doesn't run (Apple,
Deezer, MusicBrainz, Wikipedia, LRCLIB, YouTube) and a model it doesn't run
either, any of which may be slow, wrong, or gone.

So there are two ways to fail, and the second is the worse one:

1. **A glitch**: it hangs, errors, loses something, or does it twice.
2. **A wrong answer**, said with a straight face.

The load is small and spiky: people browsing, one nightly job, and now and then
somebody's script. What is scarce isn't our own machines but other people's
patience: MusicBrainz takes one question a second from an address, Apple about
twenty searches a minute, and the model's plan runs three requests at once and
has an end.

## What must always be true

| # | Invariant | Kept by |
|---|---|---|
| 1 | "There is none" and "nobody answered" are different answers. Only the first may be kept, or shown as a fact. | `lib/lookup/either.ts`, `Unanswered` in `lib/musicbrainz.ts`; 404 and 502 `no-store` |
| 2 | A song, sleeve or date is only used if it is the one asked for. No match beats a wrong one. | `lib/identity.ts`, and nowhere else |
| 3 | A year is when the record first came out, by the earliest source that has it, or it isn't given. | `lib/lookup/dates.ts` |
| 4 | The model can only name a record it was shown, by its number. What it writes about one is checked against what it read. | `Numbers` in `lib/dig/shop.ts`, `Evidence` in `lib/quests/evidence.ts`, `lib/liner/plain.ts` |
| 5 | A record is in the archive once; a heart, a record in a crate and a quest once a person. | unique constraints in `supabase/schema.sql` |
| 6 | A person reads and writes their own rows and nobody else's. Only the nightly job writes to the archive. | grants and row level security, both |
| 7 | Nothing a listener did is lost: not by a second device, a lost answer, or a day offline. | `lib/sync.ts` (three-way merge), `lib/quests/sync.ts` (facts only add up) |
| 8 | Everything has an end: every request a deadline, every body a size, every map a limit, every account a number of rows. | `AbortSignal.timeout`, `lib/bounded.ts` under whatever comes without one, `lib/body.ts`, `lib/rate-limit.ts`, `pulsar_has_room()` |
| 9 | The model's plan is never overspent, and visitors always have one of its three places free. | `lib/ai/allowance.ts`, `lib/ai/meter.ts`; background jobs run two at a time |
| 10 | No key, balance or address of a visitor is printed. The repository's logs are public. | `redact()` in `lib/ai/ollama.ts`, and care |

## Where things live

```
 browser ── localStorage: crates, hearts, quests        (the source of truth for one person)
    │  └── lib/sync.ts ⇄ Supabase, when signed in      (a mirror, never in the way)
    ▼
 /api/* on Vercel, stateless
    ├── the shop: lib/catalog.ts, samples-catalog.ts   (in the code; checked by hand)
    ├── the archive: Supabase `releases`               (written by the nightly job)
    ├── lib/lookup/*: Apple · Deezer · MusicBrainz     (asked live, kept by the CDN)
    └── lib/ai/*: DeepSeek through Ollama Cloud        (never the only way to an answer)
 GitHub Actions, nightly ── ingest, notes, quests, liner notes → Supabase
```

A person's collection belongs to their browser. Signing in copies it and never
takes it over, so nothing waits on the network and nothing breaks without an
account. The cost is a merge, which is where the bugs were.

## The data

`supabase/schema.sql` is the whole database in one file. It can be run on an
empty project, on any version there has been, and again. Rows that have to make
way for a new rule go to `set_aside`; none is deleted.

- `releases`: unique on `(lower(artist), lower(title))`. The ingest owns the
  facts and the notes desk owns the note, so neither can wipe the other's.
- `favorites`, `crate_items`: the whole record as JSON, with its id drawn out
  into a column that a constraint can name. They hold copies and not foreign
  keys: a crate may have a record the archive has never seen, and nothing the
  ingest does may break a crate.
- `quest_progress`: `updated_at` is compared on write, so one device notices
  that another has been there.
- `daily_quests`: the first quest written for a day is that day's.

Every index answers a question that is asked. At 60,000 records, before and
after:

| Question | Index | Before | After |
|---|---|---|---|
| a word anywhere in a name | trigram, on artist, title and genre | 90.5 ms | 0.21 ms |
| one record by its name | trigram, on title | 25.2 ms | 0.3 ms |
| a page of hearts | `(user_id, added_at desc)` | 2.6 ms | 0.9 ms |
| the wall, newest first | `(release_date desc, created_at desc)` | 0.6 ms | 0.5 ms |

That costs 16 MB more of index, all of it paid by a job that runs at night.

The site must work with this file run or not, since only the owner can run it:
the code asks for what may be missing and does without.

## How a look-up goes

1. The shop first: no network, and checked by hand.
2. Then the outside, in an order. The next one is asked when the first has
   nothing, didn't answer, or had something that only *may* be it.
3. Every candidate is scored by `lib/identity.ts`: the artist (0–3) and the
   title (0–4), where the same song in another edition is itself and a live
   take, a remix or a translation is another recording. Imitations are out.
4. A slow first place doesn't hold up the second: after 2.5 seconds both are
   asked, and whichever finds something is the answer.
5. The answer says whether it is **sure**. Sure answers are kept by the CDN for
   a day or longer, unsure ones for minutes, and silence not at all.

MusicBrainz has a single queue in each server (`lib/musicbrainz.ts`): a burst of
four, then one a second. The place in it is taken underneath Next's cache, where
a question really leaves: an answer that was kept waits for nobody. A question that can't have its turn before its deadline
is told so at once and doesn't wait to find out.

## When things go wrong

| What | What happens |
|---|---|
| Apple is down | Deezer and MusicBrainz are asked. All down: 502, `no-store`, and the page says it couldn't look, not that there is nothing. |
| MusicBrainz is busy | It is asked again, more slowly, until the deadline; then the answer goes out as incomplete and is kept for minutes. |
| The model is slow, down or used up | Quests fall back to templates, stations to the sample book and the shelf, the Selector to the shelf. The host is asked what is left of the plan, and at 3 % nothing more is sent. |
| The model takes a question and never answers | Three wait it out (25 seconds at most, with something on the page). After that nobody does: it is left alone, and one question a minute goes to see. |
| Supabase is down or slow | The wall shows the shop. Changes stay in the browser and go up later. |
| Supabase takes a question and never answers | Whoever is there in the first five seconds waits them out. After that everybody is told at once, one request in ten seconds goes to see whether it is back, and the log says so once. |
| A catalogue takes a question and never answers | The next one is asked after 2.5 seconds without waiting for the first to give up. |
| An answer that was kept has gone old | It is given as it is, and asked for again behind it. Next takes the time limit off that second question and, in 15.5, makes the visitor wait for it: `lib/bounded.ts` ends it after four seconds, and then leaves that catalogue alone for a minute. |
| The same thing is written twice | The constraint makes it one. A crate's id is made in the browser, so a lost answer doesn't make a second crate. |
| Two devices change the same thing | Three-way merge: what the server held when this device last looked is what tells "added there" from "taken out here". With nothing to go by, both copies are kept. |
| Somebody floods it | A limit for each route and household (IPv6 by /64), bodies cut off as they are read, and 429 with `Retry-After`. |
| A nightly job dies half way | Every step can be run again: writes are upserts, and work already done is skipped. |
| Garbage comes in | 400 with a reason, before anything is spent on it. |

## Decisions, and what was turned down

- **Postgres rules over checks in the code.** The browser writes to Supabase
  directly, so a check in our code is only a suggestion.
- **No job queue, no Redis.** One nightly job and a CDN do what those would.
  The price is that a limit counts for each server: a brake, not an exact bill.
  The exact number is the model host's, and it is asked.
- **Look-ups live, not copied into a table.** Catalogues change and their terms
  don't like copies. The CDN is the cache; when it is cold, somebody waits a
  second or two.
- **Recorded answers over mocks.** `test/known` holds what Apple, Deezer and
  MusicBrainz really said about 231 records. Made-up answers agree with whatever
  the code believes. A change to the matching is scored against all of them.
- **A real Postgres in the tests** (`npm run test:db`), with PostgREST in front
  and something between that can be told to stall, fail or lose an answer. It
  found that hearts had never once been saved. Every mocked test had passed.
- **The model's three places are the host's to share out.** Past three it keeps
  a queue of its own, and refuses when that is full; a refusal is tried once
  more and then done without. A second queue here would only see one server's.
- **Kept out:** guessing a YouTube id, a date from the edition on sale, and a
  model's word for anything that can be looked up.

## Running it

| | |
|---|---|
| Is the archive there, and is the nightly job doing its work? | `GET /api/health`: how many records, and days since the last was added |
| Known answers, scored | `npx vitest run test/known.test.ts`; new ones to read: `READ=1` |
| Ask the catalogues again | the daily workflow, input `known` (`1`, `shop`, `samples`, `sources`, `songs`) |
| The database, for real | `npm run test:db` (needs Postgres 16) |
| At full size, with everything around it going wrong | `npm run rehearse` (Postgres 16, four minutes): what must hold is checked, and the figures printed |
| Everything on the live site | the live-site workflow, input `all` |
