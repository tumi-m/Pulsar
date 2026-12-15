# Brief: Quests interface

## Deliverable
In-app UI motion: the Quests panel, an always-visible quest tracker, step
actions, hints, the completion moment and the badge shelf. The engine is
already built — `lib/quests/store.ts` (`useQuests()`, `addQuest()`,
`abandonQuest()`, `ensureDailyQuest()`), `lib/quests/progress.ts`
(`stepProgressText()`), the API routes `GET /api/quests/daily`,
`POST /api/quests/generate`, `POST /api/quests/hint`, and the bus events in
`lib/events.ts` (`pulsar-open-quests` request, `pulsar-quest-complete`). Read
`docs/quests.md` first. Build UI only; don't change engine behaviour (a small
additive export is fine if a component truly needs it — say so).

## Where it appears
- **Tracker** — a compact LCD readout always on screen while a quest is
  active, e.g. `QUEST · 2/4`, beside the floating dock (it must not collide
  with the dock, the player bar or the bottom search bar at 390×844). Tapping
  it opens the panel. When a step completes anywhere in the app it pulses and
  shows the step for a moment ("✓ Crated Untrue").
- **Panel** — opened from the tracker, from a new "Quests" section in the
  Sidebar menu, and by `request("pulsar-open-quests")` (use `onRequest`).
  Desktop: a right-hand panel like Samples. Phone: a bottom sheet. Escape and
  the back gesture close it (`useBackClose`), focus is handled (`useDialog`).
- **In the panel:**
  - **Today's quest** as a cassette J-card: title, blurb, the badge's accent
    stripe, and the steps as the J-card's tracklist. Each step has an LED
    (off → lit when done), its label, `stepProgressText()` for counted steps,
    a **Go** action and a **Hint** action.
  - **Go**:
    - `listen`: open the release (`emit("pulsar-open-release", step.release)`).
    - `crate`: open the crate picker (`emit("pulsar-crate-picker", step.release)`).
    - `favorite`: open the release.
    - `open_samples`: open the song's breakdown (`/samples?artist=…&title=…`).
    - `*_matching`: start the Selector with a prompt built from the filter
      (`request("pulsar-ai-activate")`), or close the panel so the grid shows.
    - `export`: open the crate panel (`request("pulsar-open-crate", "playlist")`).
  - **Hint** calls `/api/quests/hint` and shows the text inline under the
    step. While it loads, a small tape loader shows; on failure, the step's
    static hint.
  - **"Dig up a quest for me"** generates a personal quest
    (`POST /api/quests/generate` with a `TasteSummary` built from
    `lib/taste`, recent crates and favourites). While the agent works (it can
    take 10–40 s) show the cassette `TapeLoader` and a line that reads like
    a crate-digger, not a spinner. A 429 shows when they can try again. Show
    whether the quest came from the AI or the template fallback only as a
    quiet detail.
  - Up to 4 more active personal quests, collapsible, each abandonable.
  - **Badge shelf**: earned badges as small cassette spines in their accent
    colours, newest first.
- **Completion moment** — when `pulsar-quest-complete` fires: the J-card gets
  a "DUBBED" stamp, the badge drops onto the shelf, the success sound plays
  (already wired in the store). Offer a share card (extend `lib/cards` with a
  quest badge card, `POST /api/card` kind `quest`) — optional if time is short;
  say so.

## Motion
Animation is part of the deliverable, not polish for later. Every beat below
has a reduced-motion form (final state, opacity at most), uses the tokens in
`lib/motion.ts` (`EASE`, `DUR`, `SPRING`, `SPRING_SOFT`, `fadeUp`, `pop`,
`staggerParent`, `sheet`), and loads GSAP / Anime.js only through
`lib/gsapLoader.ts` / `lib/animeLoader.ts` when the panel opens or the beat
fires: never in the home page's first load. Content is never hidden waiting
for a library: if it's late, the beat is skipped.

| Moment | Animation | Tool |
|---|---|---|
| Tracker appears | slides up from behind the dock and settles with a small overshoot; its LCD wakes digit by digit | Motion (`SPRING`), CSS |
| Step done, anywhere in the app | the tracker's LED flashes lcd-green, its counter rolls to the new number like a tape counter, and a one-line marquee ("✓ Crated Untrue") scrolls across the LCD for ~2 s | Motion |
| Panel opens | the J-card slides out of its cassette case (sheet on phone, side panel on desktop), then the steps deal in down the tracklist | Motion `sheet()` + `staggerParent()` |
| Step LED lights | glow bloom on the LED, and a hand-drawn tick draws itself through the step's number | Anime.js (`svg.createDrawable`) |
| Counted step advances | a thin tape-pack bar under the step winds forward to the new count | Motion |
| Go pressed | the key depresses (CSS `:active`), the panel steps aside so the app shows what Go opened | CSS, Motion |
| Hint arrives | the hint types onto a strip of label tape under the step | GSAP ScrambleText (Space Mono) |
| Digging up a quest | the cassette `TapeLoader` plays while record sleeves flip past like a crate being dug; the line under it changes every few seconds ("Checking the liner notes…") | dotLottie, GSAP timeline |
| New quest arrives | its J-card drops into the slot, the title prints letter by letter, the steps deal in | Motion `SPRING_SOFT`, GSAP ScrambleText |
| Quest complete | a "DUBBED" rubber stamp lands on the J-card (scale 1.4 → 1, slight rotation, overshoot), then the badge flies from the card onto the shelf as a shared-element transition | Motion (`pop`, `layoutId`) |
| Badge shelf | the newest spine gets one light sweep across it; spines tilt slightly on hover (pointer devices only) | CSS, Motion |
| Abandon quest | the J-card slides back into its case and the list closes the gap | Motion `layout` |

Timing: no beat longer than ~1.2 s except the generation loop. Nothing loops
forever while the panel is closed.

## Format
Responsive: 390×844 touch and 1280×800. The tracker and panel together add at
most ~3 kB to the home page's First Load JS (316 kB today): the panel is
lazy-loaded (the `CrateVideoFrame` pattern — a light frame shown at once,
content loaded by hand with a retryable failure, never `next/dynamic` without a
fallback), and only the tracker is in the first load.

## Feeling
A tape deck's tracklist being ticked off: tactile, a little nostalgic, quietly
satisfying. Walkman palette (deck, ink, sony orange, tps blue, sport yellow,
lcd green, vu red), Inter + Space Mono, J-card and LCD idioms already in the
app (`app/globals.css` `.jcard`, `components/PhysicalMedia.tsx`).

## Constraints
- Reduced motion: everything has a final-state form (`useReducedMotion` from
  `lib/motion.ts`, which follows the OS setting live). No travel, no pulse.
- Touch: no Motion `whileTap`, no focus-triggered reveals; CSS `:active` press.
  Motion's transforms override Tailwind `translate-*`: centre with flex.
- Accessibility: the tracker is a button with a full accessible name ("Quest:
  Bristol, 1994 — 2 of 4 steps done"); step completion is announced through a
  polite live region once (not on every render); the panel is a dialog.
- Quest text is untrusted model output: render as plain text only.
- Empty, loading, error and offline states for the daily fetch, generation
  and hints.
- No quest yet (first visit before the daily arrives): the tracker stays
  hidden; the panel offers "Dig up a quest".

## Done when
- [ ] Tracker shows the active quest's progress and opens the panel; hidden
      when there's no active quest.
- [ ] Every Go action does what's listed above, and doing it in the app ticks
      the step (LED lights, tracker pulses) without reopening the panel.
- [ ] A personal quest can be generated, shows progress and can be abandoned.
- [ ] Completing a quest shows the stamp and moves the badge to the shelf.
- [ ] Every beat in the Motion table is implemented and was looked at
      mid-flight (slowed-down or fake-clock screenshots), not only at rest.
- [ ] GSAP and Anime.js arrive only when the panel opens or a beat fires;
      the home page's first load is unchanged by them.
- [ ] Reduced motion shows final states; no console errors at 390×844 (touch)
      and 1280×800; Escape/back close the panel; focus returns to the opener.
- [ ] Home First Load JS grows by ≤ 3 kB; an e2e spec covers: daily quest
      appears → crate the target record → step done → quest completes.
