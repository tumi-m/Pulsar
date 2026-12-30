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
| 1 | "There is none" and "nobody answered" are different answers. Only the first may be kept, or shown as a fact. A refusal that comes as a 200 is made a refusal before anything keeps it. | `lib/lookup/either.ts`, `Unanswered` and `paced` in `lib/musicbrainz.ts`; 404 and 502 `no-store` |
| 2 | A song, sleeve or date is only used if it is the one asked for. No match beats a wrong one. | `lib/identity.ts`, and nowhere else |
| 3 | A year is when the record first came out, or it isn't given. Apple's day is taken, and doubted from when there was a shop to put a record up again in; the day of the edition on sale is nobody's. | `lib/lookup/dates.ts` |
| 4 | The model can only name a record it was shown, by its number. What it writes about one is checked against what it read. | `Numbers` in `lib/dig/shop.ts`, `Evidence` in `lib/quests/evidence.ts`, `lib/liner/plain.ts` |
| 5 | A record is in the archive once; a heart, a record in a crate and a quest once a person. | unique constraints in `supabase/schema.sql` |
| 6 | A person reads and writes their own rows and nobody else's. Only the nightly job writes to the archive. | grants and row level security, both |
| 7 | Nothing a listener did is lost or undone: not by a second device, a lost answer, or a day offline. What is on a browser belongs to one account, and never goes to another. | `lib/shelf.ts` (whose it is), `lib/sync.ts` (three-way merge), `lib/quests/sync.ts` (facts only add up) |
| 8 | Everything has an end: every request a deadline, every body a size, every map a limit, every account a number of rows and of bytes. | `AbortSignal.timeout`, `lib/bounded.ts` under whatever comes without one, `lib/body.ts`, `lib/rate-limit.ts`, `pulsar_has_room()` |
| 9 | The model's plan is never overspent, and visitors always have one of its three places free. | `lib/ai/allowance.ts`, `lib/ai/meter.ts`; background jobs run two at a time |
| 10 | Nobody takes everybody else's turn: at the model, at a catalogue, or in the day's YouTube searches. | `lib/turns.ts`, `lib/rate-limit.ts` |
| 11 | No key, balance or address of a visitor is printed. The repository's logs are public. | `redact()` in `lib/ai/ollama.ts`, and care |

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
account. The cost is a merge, which is where the bugs were:

- **Whose it is.** A shelf is claimed by the first account that signs in on it.
  Signing out puts it away under that account's name and leaves an empty one, so
  the next person on the same browser neither sees it nor sends it up as theirs.
- **What was meant.** Before something is sent it is noted that it is being
  sent. If the answer is lost, the next look tells "it got there" from "it was
  taken out since", and a record that was taken out stays out.
- **What order.** A row's place is a time. Devices' clocks don't agree, so each
  remembers the latest time it has seen or given, and puts what it adds after it.
- **A row the database won't have** is found by halving the batch, put aside and
  said on the page. The rest goes up. One bad row used to hold up everything
  behind it, for good.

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

"The same record" is one rule, `recordKey` in `lib/identity.ts`, for the wall, the
archive, stations, the book of sleeves and the cache. Brackets that name an
edition are dropped and brackets that name another record are not, so Weezer's
Blue and Green are two, and Taylor Swift's 1989 isn't her other one.

A preview is that recording or none. A live take, a remix or somebody's cover is
never played as the song, though it has the name.

## Whose turn it is

What a visitor asks for goes out in one of these lines, one of each in every
server (`lib/turns.ts`), and is paced underneath Next's cache, where a question
really leaves: an answer that was kept waits for nobody.

| | At once | Then |
|---|---|---|
| MusicBrainz | 4 | one a second, which is what it says |
| Deezer | 15 | one in 150 ms; it says fifty in five seconds |
| Apple | 20 | one in 250 ms; it says about twenty a minute, and is stricter some days than others. When it refuses it is left alone for twenty seconds |
| The model | 3, and 2 of any one visitor's | when one is done |

The next turn goes to whoever has gone longest without one, counted from when
they came. So one question waits for one turn of each of the others at most, and
nobody who comes later goes in front. An album is two or three questions: the
first three of anything come before what hasn't begun, or on a busy day nothing
is ever finished, and nobody sees one visitor go by more often than three times.
A question that can't have its turn before its deadline is told so at once and
doesn't wait to find out. A wall of covers counts as somebody else, behind the
song its own visitor presses play on.

Waiting for the model isn't its silence, and three silences of one visitor's
only turn it off for them.

## When things go wrong

| What | What happens |
|---|---|
| Apple is down | Deezer and MusicBrainz are asked. All down: 502, `no-store`, and the page says it couldn't look, not that there is nothing. |
| MusicBrainz is busy | It is asked again, more slowly, until the deadline; then the answer goes out as incomplete and is kept for minutes. |
| MusicBrainz takes longer over a date than a page waits | The page goes out without the year. The question goes on for up to fifteen seconds and is kept, so whoever comes next has it (`lib/lookup/later.ts`). An artist's records that went out like that say so (`more`), are kept for five seconds, and the page asks for them again by itself. It had to have had its turn while somebody was waiting, so what is left behind can't pile up. |
| The model is slow, down or used up | Quests fall back to templates, stations to the sample book and the shelf, the Selector to the shelf. The host is asked what is left of the plan, and at 3 % nothing more is sent. |
| The model takes a question and never answers | Three wait it out (25 seconds at most, with something on the page). After that nobody does: it is left alone, and one question a minute goes to see. |
| Everybody asks the model at once | They wait here, up to fifteen seconds, and are then told there is a queue and answered from the shelf. One visitor may have two going and four waiting. |
| Supabase is down or slow | The wall shows the shop. Changes stay in the browser and go up later. |
| Supabase takes a question and never answers | Whoever is there in the first five seconds waits them out. After that everybody is told at once, one request in ten seconds goes to see whether it is back, and the log says so once. |
| A catalogue takes a question and never answers | The next one is asked after 2.5 seconds without waiting for the first to give up. |
| An answer that was kept has gone old | It is given as it is, and asked for again behind it. Next takes the time limit off that second question and, in 15.5, makes the visitor wait for it: `lib/bounded.ts` ends it after four seconds, and then leaves that catalogue alone for a minute. |
| The same thing is written twice | The constraint makes it one. A crate's id is made in the browser, so a lost answer doesn't make a second crate. |
| Two devices change the same thing | Three-way merge: what the server held when this device last looked is what tells "added there" from "taken out here". With nothing to go by, both copies are kept. |
| What is set up here can't be looked up | It isn't kept as an answer. Nobody is told that a service isn't set up, or sent to one without an id: it says that it couldn't look, and offers to try again. |
| A streaming service is slow, busy or gone in the middle of an export | A song that wasn't answered for is asked for once more, and is then listed as unsure and not as missing. Told to wait up to thirty seconds, it waits; longer, and it says how long. Four in a row with no answer end it. A playlist is never replaced by a shorter one because the service was down (`lib/dsp/asking.ts`). |
| Somebody hides an order to the model in a title, an article, a cover or a shared crate | The model is told that all of it is information. Then the code reads what it wrote, whatever the reason for it: an address, a handle, a number to call or a sales pitch goes back, and never on to a sleeve, a quest or a station (`lib/ai/printable.ts`). At the counter, where words go out as they are written, addresses are taken out on the way. |
| Two people use one browser | Signing out takes the collection and every streaming account with it. What wasn't sent yet is kept for whoever it belongs to. |
| Somebody floods it | A limit for each route and household (IPv6 by /64), bodies cut off as they are read, and 429 with `Retry-After`. What they are let have, they have in turn with everybody else. |
| Somebody who should have been asked wasn't answering while a sleeve was being written | The notes say so (`partial`), are handed out for twenty minutes and are written again. At night such a record waits for another one. |
| The archive can't be read when the home page is made again | The page there is stays up. One without the archive used to take its place. |
| A nightly job dies half way | Every step can be run again: writes are upserts, and work already done is skipped. |
| A nightly job does nothing | It ends red, and GitHub writes to the owner: nothing found, nothing saved, a quarter lost, no model, no answers, half the settings (`agent/verdict.ts`). Not being set up at all is no failure. |
| Garbage comes in | 400 with a reason, before anything is spent on it. |

## Decisions, and what was turned down

- **Postgres rules over checks in the code.** The browser writes to Supabase
  directly, so a check in our code is only a suggestion.
- **No job queue, no Redis.** One nightly job and a CDN do what those would.
  The price is that a limit, a line and a breaker count for each server: a brake,
  not an exact bill. Vercel keeps few servers for a site this size and sends many
  visitors to each, but ten servers would let through ten times as much. The
  exact number is the model host's, and it is asked; the catalogues say no for
  themselves, and are then left alone. If the site grows, this is the first thing
  to change: `lib/turns.ts` and `lib/rate-limit.ts` are the two places.
- **Look-ups live, not copied into a table.** Catalogues change and their terms
  don't like copies. The CDN is the cache; when it is cold, somebody waits a
  second or two.
- **Recorded answers over mocks.** `test/known` holds what Apple, Deezer and
  MusicBrainz really said about 231 records. Made-up answers agree with whatever
  the code believes. A change to the matching is scored against all of them.
- **A real Postgres in the tests** (`npm run test:db`), with PostgREST in front
  and something between that can be told to stall, fail or lose an answer. It
  found that hearts had never once been saved. Every mocked test had passed.
- **A queue for the model in each server, and not only the host's.** This says the
  opposite of what it said. Leaving it to the host was simpler, and let one person
  with twenty questions have all of its places: of the four others who asked, none
  was answered. Ours only sees one server's visitors, and that is where they meet.
- **Fair by visitor, not first come first served**, and the first few questions of
  one thing before the next thing. Tried without that second half: with the
  catalogues refusing as they really do, 2 of 202 albums were finished.
- **One schedule.** The nightly job is GitHub's. Vercel had one of its own at
  another time, which did a quarter of it and told nobody how it went.
- **Keys to the steps that use them.** `npm ci` runs other people's scripts, and
  had every key there is in its environment.
- **What the model writes is judged by code, and not only by the model.** A second
  model reading the first can be talked round by the same sentence.
- **What a question is about is said beside it.** The crate somebody has open was
  one of a dozen notes, and five of nine plain questions about one were answered
  wrongly ("the quietest in here" from the whole shop, ninety records counted as
  forty). Right before the question, and whole, 21 of 22 were right and the last
  one said nothing. `npm run tryout -- crates` asks them again.
- **A day is doubted only for a reason.** Of the albums everybody knows Apple had
  no year wrong. Of 546 records by sixteen people, EPs and all, it had some from
  the day they were put up again: Burial's *Kindred* in 2014. "The earliest wins"
  would mend those and break others, since MusicBrainz has *Kid A* from its
  pre-order and *100th Window* from a list. So it wins with a full day in an
  earlier year, over a day the shop was open on, and otherwise loses
  (`npm run tryout -- years` prints what both say).
- **People are looked for by their own name as well as the sleeve's.** *Expensive
  Shit* is by Fela Ransome Kuti there, and wasn't found, so it got the day of the
  edition on sale: 2013, for a record from 1975.
- **Their name at the front of a title says nothing.** *At Town Hall* on sale is
  *Nina Simone at Town Hall* in the book, and was from 2005 for want of it. It is
  left out only when dates are looked up: a page and a printed sleeve still go by
  the whole title. And a record that calls itself an expanded edition or a
  remaster never takes its own day on sale for the record's.
- **Kept out:** guessing a YouTube id, a date from the edition on sale, and a
  model's word for anything that can be looked up.

## Running it

| | |
|---|---|
| Is the archive there, and is the nightly job doing its work? | `GET /api/health`: how many records, and days since the last was added |
| Known answers, scored | `npx vitest run test/known.test.ts`; new ones to read: `READ=1` |
| Ask the catalogues again | the daily workflow, input `known` (`1`, `shop`, `samples`, `sources`, `songs`) |
| The database, for real | `npm run test:db` (needs Postgres 16) |
| At full size, with everything around it going wrong | `npm run rehearse` (Postgres 16, five minutes): what must hold is checked, and the figures printed. The catalogues in it refuse as the real ones do |
| Everything on the live site | the live-site workflow, input `all` |

## What it doesn't do

- **Two servers don't know of each other** (above).
- **Making accounts isn't limited here.** One account has an end; how many a
  person may make is Supabase's to say, under Authentication, Rate Limits.
- **An address is all it knows of a visitor who isn't signed in.** An office
  behind one address shares one allowance.
- **It can't tell a well-put lie in an encyclopedia article from the truth.** It
  can only see to it that nobody is sent anywhere by one.
- **The streaming services were tested against stand-ins** that refuse, stall and
  forget as the real ones say they do, and not with a paid account on each.
- **Records with the very same name by the same people** (four called Peter
  Gabriel) can't be told apart by it.
- **GitHub turns off the schedule of a public repository after sixty days with no
  commits.** `/api/health` says how many days ago the last record was added.
