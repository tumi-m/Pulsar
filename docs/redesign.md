# Pulsar: smoothness redesign and next/previous, the plan

Inputs: the runtime audit (R1–R16), the design audit (P1–P21), and three proposals: CONTINUITY, CALM and TACTILE DECK.
Repo: /home/user/Pulsar (Next 15 App Router, React 19, Tailwind 3.4, motion 12.43).

The plan runs after the concurrent quests workflow lands. Six files are shared with it, and this plan edits them on top of its changes:
- components/player/PlayerProvider.tsx
- components/FloatingDock.tsx
- components/ExportSheet.tsx
- components/SamplePage.tsx
- app/layout.tsx
- lib/collection.ts (this plan does not touch it)
- lib/sync.ts (this plan does not touch it)

Every edit must keep `takeCountedListen`, `LISTEN_AFTER_S`, the `pulsar-listen-counted` emit and the `<QuestEngine />` mount exactly as the quests workflow leaves them.

---

## 1. Verdict

All three proposals map all 28 measured high and medium problems (R1–R13, P1–P15). They differ in how they get there, what they add, and how the result can be verified.

| Direction | Coverage | Risk (10 = safest) | Effort (10 = cheapest) | Walkman fidelity | Next/prev design | **Score** |
|---|---|---|---|---|---|---|
| **CALM** | 9 | 8 | 7 | 7 | 8.5 | **8.5** |
| TACTILE DECK | 9.5 | 6 | 5 | 9.5 | 9 | 7.8 |
| CONTINUITY | 9 | 5 | 4 | 8 | 7.5 | 7.0 |

**Winner: CALM.**
- It removes motion rather than adding it, and nearly all the measured jank is work nobody sees: 720 tile renders per scroll, 60-tile remounts on every album open/close, 60–300 tile renders per play/pause, four ambient layers, stacked blurs, chrome that flies on scroll.
- It gives every change a count-based acceptance (renders, mounts, distinct positions, CLS, layouts) and ships a calm e2e gate. That matters on this shared, software-rastered machine, where fps and INP are noise.
- Next/previous depends only on the tile subscription, so it can ship straight after the engine fixes.

**Grafted from TACTILE DECK.** It had the strongest identity and transport, plus two new measured findings.
- The audio-unlock prime: the SILENT_WAV prime's play and pause events flip `playing`, so the first click anywhere re-renders every tile 5 times (300 renders). Fix: filter those events.
- The per-id collection selector: today one `pulsar-collection-change` re-renders 111 tiles.
- LCD queue counter (`CRATE 03/12`) and a mode lamp (LOOP / CONT / SHUF).
- CONT mode for explicit "Play all" keys; a fixed shuffle permutation for bounded sources.
- Optimistic `current` on skip; base-id matching, so an album tile lights up while one of its tracks plays.
- Grouped mode uses uniform 1×1 tiles with row flow, because dense packing would pull tiles above a header.
- Long-press as a held key: it reveals on release, with a whole-tile click guard.

**Grafted from CONTINUITY.** It had the strongest evidence: a measured prototype.
- The desktop album "push": the panel slides in from the right while the visible tiles FLIP to the half-width columns in the same frame, anchored on the tapped tile. On the committed build the prototype measured:
  - 59 vs 10 frames;
  - 6 vs 42 layouts;
  - 0 vs 6 long tasks;
  - 0 vs 60 tiles removed.

  This uses WAAPI FLIP (`lib/flipGrid.ts`), not CALM's View Transitions, which snapshot the root, route pointer input to the overlay for about 280 ms during a pinch, and have patchier support.
- The hero moves as a rigid `translateX(-25vw)` instead of a padding transition.
- The forward stack (next after a previous in shuffle returns to where you were) and prefetching the next preview URL, which keeps lock-screen skips synchronous on iOS.
- `artCache`, so an Artwork whose src is already decoded mounts with no placeholder and no fade.
- The `FF` / `REW` LCD flash on a skip; the "Show in grid" menu row; panels whose entrance animates the whole `transform` string, so Motion can run it as WAAPI.
- One spring expressed as a CSS `linear()` easing (`--spring`) for CSS-driven motion.

**Rejected or deferred**, each with a reason:
- `seekbackward` / `seekforward` Media Session handlers (CONTINUITY): with them, iOS shows ±10 s keys instead of the track keys the user asked for.
- K as play/pause (CONTINUITY): no global single-key shortcuts; Space is never taken over.
- Shared-element art flights (tile → sheet, source → bar), phone bar swipe and swipe-down-to-close, album-header swipe with "linked" sheets, and haptics (`navigator.vibrate`): all need real-device threshold tuning, and each flight needs an arrive-in-place fallback. None of them is needed for the measured smoothness. They are deferred to a later wave once the gate is green, and can reuse `lib/flipGrid` and `artCache`.
- Merging Genre and Refine into one Filter key, the flat default desktop grid (grouping only after a pinch), and Favourites as a FAB: these are IA churn without a measured problem. Grouping stays at today's thresholds; it now costs nothing because it is CSS-only.

## 2. Principles

1. **One gesture, one motion.** A tap, scroll or skip moves one thing. Anything it causes starts in the same frame with the same timing and moves as its consequence (the panel pushes the grid), or holds still. No other chrome reacts. Nothing moves behind a scrim.
2. **Nothing moves that the user didn't move.** No ambient loops in view, no scroll-stop nudges, no replayed entrances. The only loops left are tied to audio (reels, LevelMeter, the sheet's EQ, all CSS), and they pause when hidden or busy.
3. **Content first.** Server HTML is the final state: tiles visible, H1 sharp, columns already right (set by a pre-paint script plus CSS). Only content inserted later fades in.
4. **React stays out of the frame loop.** Scroll, gesture and busy state reach the DOM as `<html>` attributes and CSS. Player and collection state reach tiles by id, so a change re-renders at most 2 tiles.
5. **Stable trees.** Grouping, columns, search, album mode and pinch never change a tile's parent or key.
6. **Compositor only.** Animate transform and opacity. Never animate height, padding, top/bottom or filter, and never use Motion `layout` on fixed or large containers. At most one backdrop-filter on screen, never over moving content (target: none outside the Selector).
7. **One scale.** DUR (120/180/280/440 ms), EASE (out to enter, in to leave, inOut between states), SPRING for every sheet and panel, `pop()` for the single "Added" bounce. These are exposed as CSS custom properties and Tailwind tokens, and a lint rule enforces them.
8. **Reduced motion keeps the destination and drops the path.** Every journey has an in-place form (opacity, DUR.instant or none). Key depression is a state change and stays. `<MotionConfig reducedMotion="user">` is the backstop, and an e2e test checks that every dialog and chrome element takes at most 2 distinct positions.
9. **Touch-safe press.** CSS `:active` only, through two tokens: `press-key` (1 px down plus the keyed shadow) for transport and hardware keys, and `press-surface` (white/6%) for rows. No `whileTap`, no hover-scale, no focus reveals.
10. **Keep the Walkman.**
    - Opaque deck, metal and J-card surfaces.
    - One orange key per surface, graphite keys for the transport.
    - The LCD as the single readout.
    - Panels never cover the transport.
    - A skip never moves what the user is reading.

### 2.1 Look

Pulsar is the machine you picked. The top of a page (navbar and `.hero-plate`)
is one painted housing in the chosen finish; everything below it is a flat,
dark shelf of records.

- **Finish**: `html[data-finish]` sets `--housing-*` (`app/styles/finish.css`),
  before the first paint. It works on any element, so the menu's swatches are
  real housings.
- **Orange is the one thing to press**: `.play-key`, one per surface. Everything
  else is `.alu-key` (on paint) or `.deck-key` (on the shelf).
- **Type**: Archivo on its width axis (`.font-wide` for titles, `.font-narrow`
  for labels), Chivo Mono only on LCDs. Sentence case, 13 px floor for text
  that must be read, no wide tracking.
- **Panels are opaque** and share `.panel-head`, `.panel-title`, `.panel-key`.
  No glow, no blur, no card inside a card.
- **The faceplate holds today's record** (`lib/todaysRecord.ts`): one a day, the
  same for everyone.
- **Panels load after the page** (`next/dynamic`); a key pressed first waits in
  `lib/events` `request`/`onRequest`.

## 3. Budgets (the gate)

All budgets are counts, measured as medians of 3 or more runs on the audit's harness: phone 390×844 with 4x CPU, desktop 1280×800, with and without reduce.

| Metric | Today | Target |
|---|---|---|
| ReleaseCard renders per 5 s phone touch-scroll | 720 | **0** |
| Card renders per pause / resume / next / previous / favourite / first gesture | 60–300 | **≤ 2** |
| Grid fiber mounts per album open/close, pinch step, grouping change | 1,178–1,322 | **0** |
| Card renders on crate open (desktop) | 120 | **0** |
| Phone load CLS | 0.57 | **< 0.05** |
| Tiles or H1 at opacity 0 in SSR HTML | 60 + H1 | **0** |
| Desktop idle renderer time / inline style writes at rest | 460 ms/s, 371/s | **< 100 ms/s, 0/s** |
| Search block movement while scrolling (outside sticky) / scroll CLS | 417–604 px / 0.075–0.17 | **0 / 0** |
| Chrome elements moving per scroll gesture / per picker open at scrollY 600 (phone) | 5 / 5–6 | **≤ 1 / 0** |
| Distinct positions per dialog, panel, search, HUD under reduce | 6–21 | **≤ 2** |
| Album sheet open and playing: layouts/s from the sheet | 20 | **0** |
| Desktop album open: layouts / long tasks from animation | 42 / 6 | **≤ 6 / 0** |
| backdrop-filter elements in view | many | **≤ 1** |
| Long-press activates a control (lpprobe, 4 points) | 3/4 | **0/4** |
| Motion `repeat: Infinity` in components / numeric spring and duration literals outside lib/motion | 21 / 121 | **0 / 0 (lint error)** |
| `/` First Load JS | ~316 kB | **≤ 316 kB** |

## 4. Design by surface

### 4.1 Motion system
- **`lib/motion.ts`** keeps EASE, DUR, SPRING, SPRING_SOFT, fadeUp, pop, staggerParent, sheet, ms and the live `useReducedMotion`. It adds:
  - `restDelta: 0.5, restSpeed: 8` to both springs, so nothing creeps;
  - `springLinear(spring)`, a pure simulation that returns `{ms, easing:"linear(…)"}`, with `SPRING_CSS` and `SPRING_SOFT_CSS` derived from it (SPRING is about 340 ms with no overshoot);
  - `swap(reduced, dir)` for the bar title: x ±12 and opacity, out at DUR.fast with EASE.in, in at DUR.base with EASE.out; under reduce, opacity at DUR.instant.
- **`app/globals.css`** gets on `:root`:
  - `--dur-instant/fast/base/slow`, `--ease-out/in/inout`, `--spring` and `--spring-ms`. A unit test asserts that `--spring` equals `SPRING_CSS.easing`.
  - Under `prefers-reduced-motion: reduce`, fast, base, slow and spring-ms become 0 ms.
  - `@layer components`: `.press-key`, `.press-surface` and `.ride-bar`. `.ride-bar` is `transform: translateY(calc(-1 * var(--player-h,0px)))` with a DUR.base EASE.out transition, so everything stacked above the player glides with it.
- **`tailwind.config.ts`**:
  - `transitionDuration` instant/fast/base/slow and `transitionTimingFunction` out/in/inout/spring, all mapped to the CSS vars. `ease-out` now means EASE.out everywhere; `settle` is kept.
  - z tokens: `z-content` 10, `z-chrome` 40, `z-player` 50, `z-panel` 60, `z-modal` 70, `z-toast` 80, `z-flight` 90.
- **`components/MotionRoot.tsx`** wraps PlayerProvider's children in `<MotionConfig reducedMotion="user">` and starts the busy flags.
- **`lib/busy.ts`** keeps these `<html>` attributes:
  - `data-scrolling`: set by one passive, rAF-throttled scroll listener and cleared 150 ms after the last event; never set while `data-scroll-locked` is present.
  - `data-hidden`: follows `visibilitychange`.
  - `useDialog` adds `data-overlay` (ref-counted) and `useScrollLock` adds `data-scroll-locked`.
- **Lint**: an ESLint `no-restricted-syntax` rule flags numeric `stiffness`, `damping` and `duration` literals in `components/**`. It starts as a warning and becomes an error in the last wave.
- **CSS partials**: plain CSS (`@apply` allowed, no `@layer`), one owner each, imported from `app/layout.tsx` after `globals.css`: `app/styles/{ambient,grid,tiles,album,player,chrome,dock,search}.css`.

### 4.2 Calm stage
- One `<Ambient>` replaces ThemedBackground, ParticleField, FloatingObjects and Bubbles in the layout. It shows:
  - the theme's gradient as a static image (no `pulseGlow`);
  - a static radial glow;
  - a pre-rendered CSS star-dot texture, with the existing noise and vignette.
- No canvas, and no JS loops.
- It renders nothing on `/experience`.
- The `pulseGlow`, `bubbleRise`, `tileFloat`, `rainbowPan`, `artSheen` and `auroraDrift` keyframes are deleted.
- Any loop that survives anywhere carries `animation-play-state: paused` under `html[data-scrolling]`, `html[data-overlay]` and `html[data-hidden]`.

### 4.3 Grid (the stable tree)
- **One CSS grid, keyed by `release.id`.**
  - Date headers (`<SectionHeader data-level="day|month|year">`) are grid items with `col-span-full`, interleaved before the first item of each bucket. All three levels are rendered when the view is Latest and nobody is searching. CSS shows only `html[data-group=…]`'s level.
  - `gridGrouping()` drops `detailOpen`.
  - Grouped mode forces 1×1 spans and `grid-auto-flow: row` through CSS. Ungrouped keeps the taste spans with dense flow.
  - Headers get an opaque deck band, sticky at `top-14` on lg and `top-0` below. "Today" and "Yesterday" render client-side over an absolute date from the server.
- **Columns from CSS.**
  - `lib/prepaint.ts` exports a roughly 10-line inline script for `<head>`. It reads `innerWidth` and `localStorage.pulsar_grid_zoom`, then sets `--cols`, `data-cols`, `data-group` and `data-compact` on `<html>` using the same `colsForWidth` and `computeCols` as `lib/grid.ts`. A test runs the script against the TS for every width/zoom pair.
  - The grid uses `repeat(var(--cols), minmax(0,1fr))`, with media-query fallbacks for no-JS.
  - `<html suppressHydrationWarning>`.
  - Resize and pinch write the attributes directly. React mirrors `cols` only for the HUD.
- **Scroll storm removed.** The `scrolling` and `atTop` state, the 180 ms debounce and the `gridControls` 6→0 nudge are all gone. The press scale is CSS (`.tile-btn:active`), turned off under `html[data-scrolling]`.
- **Listeners.**
  - `touchstart` is passive.
  - The non-passive `touchmove` is attached when the second finger lands and removed on touchend or touchcancel.
  - `wheel` returns on its first line unless `ctrlKey`.
  - One column step per gesture.
- **Content first.**
  - Tiles are plain divs.
  - Only tiles appended by infinite scroll after hydration get `.tile-enter` (opacity, plus 8 px under no-preference, at DUR.base EASE.out). The first 12 are staggered 20 ms apart, and an id only ever enters once.
  - The H1 has no blur and no y entrance.
- **Desktop album push (lg).** The tile's open handler:
  1. measures the ≤24 in-view `[data-release-id]` rects;
  2. sets `html[data-detail]`: the grid wrapper switches once to the right-half reservation and 3 columns, and `.hero-inner` gets `translateX(-25vw)` through a `--spring` transition;
  3. keeps the tapped tile's viewport top with an instant `scrollBy`;
  4. re-measures and plays WAAPI transforms from the old rects to the new ones (`--spring-ms`, `--spring`, scale with transform-origin 0 0);
  5. only then calls `setSelectedRelease`.

  The FLIP is already on the compositor before React mounts the panel. Close mirrors these steps. Under reduce it is an instant reflow.
- **Pinch.** The same measure → write `--cols` → anchor → play sequence, anchored on the tile under the pinch midpoint. The HUD only fades.
- **Frozen tile sizes.** Sizes come from the taste profile snapshot at mount, view or filter change, and quiz completion, never from `collectionVersion`.
- **Tiles.**
  - `useTrackState(id)` and `useCollectionMember(id)`, through `useSyncExternalStore`.
  - Compact mode becomes `html[data-compact]:not([data-detail]) .tile-ctrl{visibility:hidden}`; the current tile's play control stays visible.
  - The play triangle calls `usePlayerActions().play(release)`, and the provider adopts the grid queue.
- **Long-press.**
  - At 450 ms the tile shows a held state (`data-held`: scale .97 plus the sony ring); nothing is revealed under the finger.
  - The controls reveal on release.
  - A capture-phase guard on the tile root swallows the click that release produces on any tile control. It clears on the next pointerdown or after 400 ms.
- **Artwork.**
  - A static J-card placeholder.
  - Fade at DUR.base.
  - Images that are already complete and decoded, or whose src is in `artCache`, mount at opacity 1 with no transition.

### 4.4 Search and chrome
- **The search row never travels.** It is extracted to `components/SearchBar.tsx`, a single instance positioned by CSS:
  - Below lg it is docked at the bottom with `.ride-bar`, above the player. It fades (DUR.fast) under `html[data-overlay]` or `html[data-bar-menu]`.
  - On focus it lifts above the keyboard with a compositor `translateY(-var(--kb-h))` from `visualViewport`, replacing today's jump to the top.
  - From lg up it is an in-flow `position: sticky; top: 56px` opaque brushed band under the hero.
- **The row**: [☰][field][Genre][Refine], plus [✦ Selector] below lg.
- **Genre and Refine** become anchored popovers with `fadeUp(reduced, 8)`; the `height:auto` drawers go.
- **The bezel** is static and lights on `:focus-within`. No `blur(22px)`.
- **`atTop`, the 80 px threshold and `layout`** go. So do the hero's reserved `pb-[132px]/[140px]`.
- **Navbar.**
  - From lg up it never hides.
  - Below lg it hides on scroll-down. This is the single scroll-linked motion: `translateY` at DUR.base, with hysteresis (48 px down past y 90, 24 px up), and opacity only under reduce.
  - It ignores scroll while `data-scroll-locked` is set and for one rAF after.
  - It drops the `pr-[50vw]` listeners and the 2 s shuffle hover-reveal.
  - Its surface becomes an opaque `bg-deck/90`.
- **Hero.** The H1 is in its final state. FeatureReel moves into the hero's flow and crossfades its lines (opacity only, DUR.base, every 6 s). It pauses off-screen and when hidden, stops after one cycle, and is static under reduce.
- **Sidebar.** `SidePanel side="left"`, tokenised, with no blur.

### 4.5 Panels (`components/ui/Sheet.tsx`)
- **`SidePanel`** (lg):
  - fixed from `top-14` to `bottom: var(--player-h)`;
  - enters from x ±100% with SPRING, animating the whole `transform` string so Motion can run it as WAAPI;
  - no scrim, no scroll lock, z-panel.
- **`BottomSheet`** (below lg):
  - bottom at `var(--player-h)`, or covering the bar with `coverBar` (z-modal);
  - y 100% → 0 with SPRING on an outer element; drag-to-dismiss on an inner element. It commits when offset + v·0.25 s exceeds 35% of the height.
  - Scrim `bg-deck/60` with no blur; scroll lock.
  - `stack` lets Export and Video layer over the crate.
- **`ResponsivePanel`** picks between the two with a shared `useMediaQuery('(min-width:1024px)')` store.
- **`PanelViews`** handles in-panel push navigation: x ±24 plus opacity, opacity only under reduce. Back pops the view before it closes the panel.
- **Wiring.** All of them keep the `useDialog` and `useBackClose` wiring and the Portal. Under reduce: opacity at DUR.instant.
- **Surfaces** are opaque deck at 95%. The transport stays visible under every panel except the Selector and the phone Samples breakdown, which carry the MiniPlayer.

### 4.6 Album sheet
- The shell is a `ResponsivePanel`: the right half on lg, a bottom sheet on phone.
- `key={release.id}` comes off the aside. Changing release swaps the content in place with a crossfade.
- The Visualise CTA's EQ bars become CSS `scaleY` keyframes (transform-origin bottom); the sweep becomes `translateX` and the dot opacity. They run only under `[data-playing=true]`, are static under reduce, and pause under `data-hidden`.
- The tracklist collapse is an instant toggle with a DUR.fast fade.
- DSP rows lose the x:-12 stagger and use `press-surface`. PlatformLinks' `whileTap` is removed.
- TrackRow drops its backdrop blur and highlights the playing row through `useTrackState(id, {exact:true})`.
- A "Play album" key starts the album queue in CONT mode. Discography rows play in a discography queue.
- LyricsPanel opens as a `PanelViews` push.

### 4.7 Crate, dock, flight, toasts
- **The crate panel** is a `ResponsivePanel` and ends at `--player-h`. Favourites becomes a tab inside it.
- **Export and Video** open as a stacked BottomSheet (phone) or a `PanelViews` push (lg). The crate container no longer animates height from 55 to 92 dvh.
- **One floating key**, a 48 px phone-only crate key with a count badge, `press-key` and `.ride-bar`. It fades while an overlay is open. Shuffle, Curator and Favourites FABs go, and so does the `navHidden` +108 px jump. There is no dock on desktop, because the navbar Crate key is always visible there.
- **Toasts** are z-toast and `.ride-bar`. While `html[data-overlay]` is set they anchor to the top safe area, so they never sit on a sheet's footer.
- **Crate cassettes** read their state through `useTrackState`. A "Play crate" key starts the crate queue in CONT mode.
- **`flyToCrate`** aims at the highest-priority `[data-crate-target]` whose rect is in the viewport and not covered (`elementFromPoint`, ignoring the ghost and scrims). Priorities:

  | Target | Priority |
  |---|---|
  | bar crate key (desktop) or the bar's art button (phone) | 4 |
  | open crate panel header | 3 |
  | dock key | 2 |
  | navbar key | 1 |

  It uses EASE.out over 0.42 s and pulses only the key it hits. With no visible target, it fades in place.
- **CratePicker** captures the tile art rect when it opens, so the ghost starts from the art rather than the row.

### 4.8 Selector, Samples, Visualiser, /experience
- **Selector.**
  - A modal centred on desktop (`sheet()`) and a `coverBar` BottomSheet on phone.
  - Opaque panel; the scrim has no blur; the aurora is a static gradient with no filter.
  - The chooser → chat swap uses `PanelViews`.
  - After a turn arrives, that turn's user bubble scrolls to `block:"start"` once: instantly under reduce, otherwise after the stagger. The thread pins to the bottom only while "thinking" shows.
  - Rows play the whole ranked result list of their turn as the queue. The MiniPlayer stays.
- **Samples.**
  - The explorer is a `ResponsivePanel` (lg width `min(44vw,560px)`). List → breakdown is a `PanelViews` push.
  - Chain keys play the chain as the queue.
  - The MiniPlayer shows only when `coversBar` is set.
  - A `/samples?artist=&title=` deep link renders the breakdown shell with skeleton rows straight away, not the landing page.
- **Visualiser.**
  - Defaults to Bars, and pauses the preview only once a video actually starts.
  - Opens only after the track menu's exit completes.
  - With `follow`, it follows `current` on next, previous and auto-advance.
- **/experience.** The FPS/FX HUD shows only behind `?debug`. The footer becomes one human line. There is no 2D canvas.

---

## 5. Next / previous

### 5.1 Model and API

There are three pieces:
- **`lib/queue.ts`**: pure and unit-tested.
- **`lib/playerStore.ts`**: the per-id external store.
- **`components/player/PlayerProvider.tsx`**: holds the queue, history and forward stack in refs. It mirrors the derived info into `PlayerState`, so actions never change identity.

```ts
export type QueueSource = "grid"|"search"|"album"|"crate"|"favorites"|"selector"|"samples"|"quest"|"discography"|"single";
export type PlayMode = "loop" | "cont";
export interface QueueInit {
  source: QueueSource; label: string;              // LCD/menu label, e.g. "LATEST", "SUMMER CRATE", "SELECTOR"
  items: readonly Release[];                       // snapshot reference, never mutated
  urls?: readonly (string | null)[];               // known preview URLs (album tracks)
  parent?: { source: QueueSource; label: string; items: readonly Release[]; index: number }; // one level only
  mode?: PlayMode;                                 // set by "Play all" keys; otherwise mode is kept
}
export interface QueueInfo { source: QueueSource; label: string; pos: number; len: number;
  canNext: boolean; canPrev: boolean; upNext: Release | null }
export interface PlayerActions {            // identity-stable for the whole visit (ref-backed)
  play(r: Release, o?: { queue?: QueueInit; index?: number }): void;
  playDirect(display: Release, url: string, o?: { queue?: QueueInit; index?: number }): void;
  playFrom(q: QueueInit, index: number): void;
  next(): void; previous(): void;
  toggle(): void; stop(): void; seek(f: number): void;
  toggleShuffle(): void; setMode(m: PlayMode): void;
  setContextProvider(fn: (() => QueueInit | null) | null): void;      // ReleaseGrid: the grid list
  setShufflePool(fn: ((cur: Release | null) => Release | null) | null): void; // today's taste picker
  setNextProvider: PlayerActions["setShufflePool"];                    // deprecated alias, kept one release
  ensureGraph(): AnalyserNode | null; getAnalyser(): AnalyserNode | null;
}
export interface PlayerState { current: Release | null; playing: boolean; loading: boolean; hasAudio: boolean;
  shuffle: boolean; error: string | null; mode: PlayMode; queue: QueueInfo | null;
  lastMove: "next"|"prev"|"restart"|"jump"|"auto"|null; moveSeq: number; skipNote: string | null }
export function usePlayerActions(): PlayerActions;
export function usePlayerState(): PlayerState;                 // bar, MiniPlayer, Visualizer, row lists only
export function usePlayer(): PlayerActions & PlayerState;       // compatibility, unchanged call sites keep working
// lib/playerStore.ts
export type TrackState = "playing" | "paused" | "loading" | null;
export function useTrackState(id: string, o?: { exact?: boolean }): TrackState; // default: base-id match (id before '#')
```

**How `play(release)` with no explicit queue picks its source**, first match wins:
1. If `release.id === current.id`, keep the queue (replay or Retry).
2. If the context provider (the grid) returns a list containing the release, adopt it at that index.
3. If the current queue contains the release, move the cursor.
4. Otherwise play `single`.

So every existing caller gets sensible next/previous without changes.

**Album parent.** `playFrom` with `source:"album"` and no parent fills in the parent from the context provider, at the album release's index.

**Audio unlock fix.** `play` and `pause` events while `src` is SILENT_WAV, or empty, are ignored. This fixes the 300-render first gesture.

### 5.2 What next and previous mean

**Modes.**
- **LOOP** is the default, and today's behaviour: a tapped preview loops.
- **CONT** auto-advances on `ended`. It starts from "Play crate", "Play album" or a quest's "Play" key, or from the LCD lamp (desktop) or the menu row (phone). It lasts for the session.
- **SHUF** is the existing boolean.
- `audio.loop = mode === "loop" && !shuffle`.

**Next**, first match wins:
1. Pop the forward stack (it is filled only by Previous in shuffle).
2. Shuffle on, bounded source (album, crate, favorites, selector, samples, quest, discography): the next item in a fixed permutation, generated when shuffle turns on or the queue is set, with the current item first.
3. Shuffle on, unbounded source (grid, search, single): the taste pool pick, no repeats (today's picker).
4. `items[index+1]`, skipping album tracks whose URL is null.
5. The parent's item after the parent's index; it becomes the queue.
6. Nothing: ⏭ is unlit.

**Auto-advance (`ended`).** With shuffle on or CONT, it calls `next()`. With nothing next, playback stops at the end. In LOOP, the preview keeps looping.

**Previous**, first match wins. It is lit whenever a track is loaded.
1. If `audio.currentTime > 3` (read from the element at press time), seek to 0. `lastMove = "restart"`.
2. Shuffle on with history: pop the history into current, and push current onto the forward stack.
3. `index > 0`: `items[index-1]`.
4. Otherwise seek to 0.

**History and forward.**
- History holds the last 50 started items from any source.
- Forward is cleared by any jump, meaning a play that isn't from next or previous.

**Missing previews.** When a next or previous lands on a record with no preview:
- It continues in the same direction after 400 ms, at most 3 times in a row. `skipNote` reads "No preview — skipped N".
- After the third, it stops on that record with the normal error and Retry.
- Taps never auto-skip.

### 5.3 Queue source per surface

| Surface and trigger | Call | source / label | items (snapshot at press) | mode |
|---|---|---|---|---|
| Grid tile: tap, play triangle, long-press reveal, `/?play=`, bar Retry | `play(r)`, adopted through the context provider | `grid` (or `search` while a query is active) / LATEST, FOR YOU, MOST STREAMED, genre, SEARCH "q" | the full `filtered` list in DOM order, including pages not loaded yet; headers are not items | kept |
| Album sheet TrackRow | `playFrom` | `album` / album title, parent = the grid at the album's index | tracks with a preview, as `${albumId}#n` displays, with their urls | kept; "Play album" → cont from track 1 |
| Discography row (in the sheet) | `playFrom` | `discography` / artist | the artist's releases as shown | kept |
| Crate panel cassette, Favourites tab | `playFrom` | `crate` (crate name) / `favorites` (FAVOURITES) | the panel's records in order | kept; "Play crate" → cont from 0 |
| Selector result row | `playFrom` | `selector` / SELECTOR | that turn's full ranked result list (not just the 12 shown) | kept |
| Samples breakdown chain key | `playFrom` | `samples` / SAMPLES · song | the chain in on-screen order: the song, direct samples, then further links | kept |
| Quest panel (quests workflow UI) | `playFrom` | `quest` / quest title | remaining listen-step releases, first unfinished first | cont |
| Anything else | `play(r)` | `single` | [r] | kept |

Further rules:
- Snapshots survive closing the surface and later filter or crate edits.
- A new play from any surface replaces the queue.
- `stop()` clears the queue, history, forward stack and Media Session.
- `next()` and `previous()` emit `pulsar-track-skip` `{from, to, dir, source}` on `lib/events`.
- Listen counting is unchanged, so a skip before `LISTEN_AFTER_S` never counts as a listen.

### 5.4 Where the keys go

All three keys are always rendered, so nothing shifts.
- ⏮ and ⏭ are graphite keys (`bg-deck-600 border-chrome-700/70 shadow-key press-key`) with lucide `SkipBack` / `SkipForward` glyphs, filled. ▶ stays the only orange key.
- Unavailable means unlit grey with `aria-disabled="true"`, never the `disabled` attribute, so focus survives reaching the end of a list.
- Labels are "Previous track" and "Next track". They contain neither "Play" nor "skip", so the existing e2e selectors `[aria-label*="Play" i]` and `/skip/i` are unaffected. The keys carry `aria-keyshortcuts` (Shift+P / Shift+N) and, on desktop, titles such as "Next track (Shift+N)".

**Desktop bar (≥ 768 px)**, left to right:
- [art 44 + title/artist]: a button sized to its content, `max-w-[22rem]`, that opens the track menu;
- a spacer;
- RiveDeck (xl and up only);
- the **LCD**: `LABEL pos/len` (e.g. `CRATE 03/12`), time `0:14 / 0:30`, the LevelMeter, and the mode lamp (`LOOP`/`CONT`/`SHUF`; a click toggles LOOP↔CONT);
- the **key bank** [⏮ 44][▶ 56×48][⏭ 44] in a recessed tray (`rounded-[14px]`, inset shadow, gap-1.5);
- a 1 px divider;
- [⇄ Shuffle 44, sport-yellow lamp when on][Crate 44][Visualise 44];
- [× Close 44], quiet, last.

Check the layout at 768, 1024 and 1280.

**Phone bar (< 768; 358 px inside at 390)**:
- [art 44 + title/artist ≈146 px with a ⌃ chevron; a tap opens the track menu];
- [⏮ 40×44][▶ 52×48][⏭ 40×44]: gap-1.5 inside the bank, gap-3 outside, with `::before` hit areas of 44 px.

The track menu holds:
- a header: `CRATE · 3 of 12`;
- an "Up next: Title — Artist" row, which skips when tapped;
- Add to crate;
- Shuffle (lamp);
- Continuous play (lamp);
- Visualise;
- Full album;
- Discography;
- Show in grid;
- Stop & close player.

Status (errors, skip notes, `SHUF`/`CONT` chips) replaces the artist line, so the bar's height, and with it `--player-h`, never changes on a skip.

**MiniPlayer** (Selector; phone Samples breakdown when it covers the bar): [art 44][title / LCD time][⏮ 36×40][▶ 44×40][⏭ 36×40][× from sm up], with 44 px hit areas.

**Visualiser and album sheet**: no new keys.
- The Visualiser follows `current`, and Shift+N/P and the media keys work there.
- The album sheet's playing row lights through the store. Nothing auto-scrolls, and an open sheet never switches to the new record.

### 5.5 Media Session (`lib/mediaSession.ts`)

The module is feature-detected (`"mediaSession" in navigator`), and every call is in try/catch.
- **Metadata**, on each `current` change:
  - title and artist;
  - album: the album title for `#n` displays, otherwise the queue label;
  - artwork at 96, 256 and 512 from the URLs the bar already uses.
- **Handlers**:
  - `play`, `pause`, `stop` and `seekto`;
  - `previoustrack`, set while a track is loaded;
  - `nexttrack`, set to **null when `!canNext`**, so the OS greys it out;
  - `seekbackward` and `seekforward`, explicitly **null**, so iOS shows track keys.
- `playbackState` mirrors `playing`.
- `setPositionState` runs on loadedmetadata, seeked, play, pause and ratechange, never on timeupdate, and only when the duration is finite.
- `stop()` clears the metadata and every handler.

Lock-screen and headphone actions call the same `next()` / `previous()`.

### 5.6 Keyboard

There is one document `keydown` listener in the provider:
- **Shift+N** = next, **Shift+P** = previous.
- `MediaTrackNext`, `MediaTrackPrevious` and `MediaPlayPause` keydowns are handled only when Media Session is missing, so nothing fires twice.
- It ignores input, textarea, select and `[contenteditable]`, `isComposing`, `repeat`, and Ctrl, Meta or Alt.
- It never takes Space, K or the arrow keys.

### 5.7 Motion and reduced motion

- The keys never move, except the 1 px press.
- The title and art block is `components/player/NowPlayingTitle.tsx`, shared by the bar and the MiniPlayer. It is an `AnimatePresence mode="popLayout" initial={false}` keyed by `current.id`, inside a fixed-size clip, using `swap(reduced, dir)`:
  - next: out to −12 px, in from +12 px;
  - previous: mirrored;
  - a jump or auto change: crossfade in place.
  - A new press re-targets from the current position; nothing queues up.
- **The LCD** flashes `▸▸ FF` or `REW ◂◂` (or `0:00` on a restart) for DUR.slow. It is a text change, so it also runs under reduce.
- The scrubber resets with no width transition.
- If interface sounds are on, `playSfx("key")` plays.
- **The bar's first appearance** is a slide only (y 100% → 0, SPRING, never translucent), and `.ride-bar` elements glide with `--player-h`.
- **Under reduce**:
  - the swap is an opacity change at DUR.instant;
  - the bar appears in place;
  - nothing flies.
- An `sr-only role="status"` line announces "Now playing {title} by {artist}" after a next, previous or auto-advance, and not on pause.

### 5.8 Performance

- **What a skip re-renders**: the old and new tile (2 cards through `useTrackState`), the bar, and the MiniPlayer if it is mounted.
- **Optimistic update**: `next()` updates `current`, `lastMove` and `moveSeq` on the press, so the title, art, LCD and tile ring change in that frame.
- **Lookups**: the preview lookup runs under an AbortController plus the existing `reqId` supersede. The last press wins.
- **Preview cache** (`lib/previewCache.ts`, an LRU of 30 by release id):
  - it is filled by every resolved lookup;
  - while a real track plays, the JSON for `upNext` is prefetched, unless `navigator.connection.saveData` is set.
- **Cache hits**: `next()` assigns `src` and calls `audio.play()` synchronously inside the gesture or Media Session handler, which is safe on iOS.

### 5.9 Edge cases

- **Rapid presses**: one fetch survives.
- **Skip during loading**: supersedes it.
- **Error state**: both keys stay enabled.
- **End of a bounded list in CONT**: playback stops and ⏭ is unlit.
- **Single-item queue**: ⏭ is unlit and ⏮ restarts.
- **Shuffle toggled mid-list**: switching it off resumes the list at the cursor.
- **A crate record deleted while playing**: the snapshot keeps it playable.
- **Track displays (`#n`)**: they light the TrackRow exactly and the album tile by base id. "Full album" still strips the `#n`.
- **Visualiser**: follows the current track. The album sheet does not.
- **Grid unmounted (another route)**: the context provider unregisters, bounded queues keep working, and `single` has no next.
- **Hidden tab**: no swaps animate, and the lock-screen keys still work.
- **Lock-screen next with no cached URL**: fetch, then play. If the browser blocks it, the status line says "Tap play".

### 5.10 Tests

- **`test/queue.test.ts`**:
  - list next and previous, and list ends;
  - album url skipping;
  - parent fall-through (album → grid);
  - the shuffle permutation, with the current item first and a seeded RNG;
  - history and the forward stack;
  - the restart boundary (3.0 vs 3.01 s);
  - `canNext` and `canPrev`;
  - the missing-preview cap of 3;
  - LOOP, CONT and SHUF auto-advance decisions;
  - snapshot immutability.
- **`test/player-store.test.ts`**: 60 subscribers, and a skip re-renders exactly 2; base-id and exact matching; a server snapshot of null.
- **`test/media-session.test.ts`**:
  - handlers registered;
  - `nexttrack` null when `!canNext`;
  - `seek*` null;
  - the album metadata rule;
  - cleared on stop;
  - no throw when unsupported.
- **`test/preview-cache.test.ts`**: LRU eviction, saveData skips the prefetch.
- **`test/player-retry.test.tsx`** keeps passing and adds:
  - the SILENT_WAV prime doesn't flip `playing`;
  - a cache hit calls `audio.play()` synchronously;
  - a superseded lookup is aborted;
  - Previous at 3.5 s seeks to 0.
- **`test/transport-keys.test.tsx`**:
  - all keys always rendered;
  - `aria-disabled` rather than `disabled`;
  - labels without "Play" or "skip";
  - `aria-keyshortcuts`.
- **`test/e2e/transport.spec.ts`**, at 1280 and at 390 touch:
  - the keys are visible;
  - Next changes the title and the LCD counter;
  - Previous within 3 s goes back; after 3 s it restarts;
  - Next is `aria-disabled` at the end of a 3-record crate;
  - Shift+N works, and is ignored while typing in search;
  - Media Session handlers are registered (an init-script stub records `setActionHandler`);
  - ≤ 2 ReleaseCard renders per Next (the fake-devtools render counter);
  - under reduce, the title block takes ≤ 2 distinct positions;
  - the live region updates.

---

## 6. Contracts between work items

These let items in one wave build in parallel.

- **Player API**: §5.1 exactly (W1-2). `usePlayer()` stays a working compatibility hook until every consumer has migrated.
- **Events** (`lib/events.ts`, W1-2):
  - `pulsar-track-skip: { from: Release|null; to: Release|null; dir: 1|-1; source: QueueSource }`;
  - `pulsar-show-in-grid: { id: string }`.
- **`<html>` attributes**:

  | Attribute | Set by |
  |---|---|
  | `data-scrolling`, `data-hidden` | W1-1 (`lib/busy`) |
  | `data-scroll-locked` | W1-3 (`useScrollLock`, set before pinning, cleared one rAF after restore) |
  | `data-overlay` | W1-3 (`useDialog` ref count) |
  | `data-cols` plus `--cols`, `data-group` (none/day/month/year), `data-compact`, `data-detail` | W2-A (pre-paint script and grid) |
  | `data-bar-menu` | W2-D (while the track menu is open) |
  | `--player-h` | NowPlayingBar (already) |
  | `--kb-h` | W3-A |

- **Classes and attributes**:

  | Class or attribute | Owner and meaning |
  |---|---|
  | `.tile`, `.tile-btn`, `.tile-ctrl`, `.tile-ctrl-play`, `[data-release-id]`, `[data-current]`, `[data-held]`, `.tile-pulse` | W2-B; `tiles.css` defines `.tile-pulse` as a 900 ms ring pulse |
  | `.release-grid`, `.grid-wrap`, `.sec-h[data-level]` | W2-A |
  | `.hero-inner` | W2-G adds it; W2-A's `grid.css` styles it |
  | `.press-key`, `.press-surface`, `.ride-bar`, `.ambient` | W1-1 |
  | `[data-crate-target="1..4"]` | §4.7 priorities |

- **ReleaseCard props** (W2-A ↔ W2-B): `{ release, index, size?, forYou?, format, onOpen(release), enter? }`. `scrolling` and `compact` are removed.
- **Visualizer**: gains a `follow?: boolean` prop (W2-D); ReleaseGrid passes it (W2-A).
- **Sheet primitives** (W1-4):
  - `SidePanel({open,onClose,label,side,width})`;
  - `BottomSheet({open,onClose,label,coverBar?,stack?,dragToDismiss?})`;
  - `ResponsivePanel(props)`;
  - `PanelViews({viewKey,dir,children})`.
- **SamplePage** gains a `coversBar?: boolean` prop (default false), which controls the MiniPlayer (W2-F).

## 7. Work items

Every item tokenises the motion literals in the files it owns, uses `lib/motion`'s `useReducedMotion`, removes `whileTap` and `backdrop-blur` from its files, and uses the z tokens. Files shared with the quests workflow are marked ⚑.

**Wave 1: foundations (parallel; no visible redesign)**

| Item | Owns |
|---|---|
| W1-1 Motion system, CSS hooks, busy flags, calm stage | `lib/motion.ts`, `test/motion.test.ts`, `lib/busy.ts`, `test/busy.test.ts`, `components/MotionRoot.tsx`, `components/Ambient.tsx`, `test/ambient.test.tsx`, ⚑`app/layout.tsx`, `app/globals.css`, `tailwind.config.ts`, `eslint.config.mjs`, `app/styles/*.css` (creates all 8), `components/ThemedBackground.tsx`, `components/ParticleField.tsx`, `components/FloatingObjects.tsx`, `components/Bubbles.tsx`, `components/PlaylistBuildOverlay.tsx`, `components/three/BassLoader.tsx` |
| W1-2 Player engine: queue, stores, Media Session, keyboard | ⚑`components/player/PlayerProvider.tsx`, `lib/queue.ts`, `lib/playerStore.ts`, `lib/mediaSession.ts`, `lib/previewCache.ts`, `lib/events.ts`, tests |
| W1-3 Shared hooks: per-id collection store, touch store, lock and dialog flags | `lib/useCollectionState.ts`, `lib/useIsTouch.ts`, `lib/useScrollLock.ts`, `lib/useDialog.ts`, tests |
| W1-4 Sheet primitives | `components/ui/Sheet.tsx`, `lib/useMediaQuery.ts`, `test/sheet.test.tsx` |

**Wave 2: surfaces (parallel)**

| Item | Owns |
|---|---|
| W2-A Grid: stable tree, CSS columns, scroll, pinch, album push, frozen sizes, grid queue | `components/ReleaseGrid.tsx`, `lib/grid.ts`, `test/grid.test.ts`, `lib/prepaint.ts`, `test/prepaint.test.ts`, `lib/flipGrid.ts`, `test/flip-grid.test.ts`, `components/SectionHeader.tsx`, `app/styles/grid.css`, ⚑`app/layout.tsx` |
| W2-B Tiles and artwork | `components/ReleaseCard.tsx`, `components/Artwork.tsx`, `lib/artCache.ts`, `test/artwork.test.tsx`, `app/styles/tiles.css`, `test/e2e/touch.spec.ts` |
| W2-C Album sheet | `components/ReleaseDetail.tsx`, `components/PlatformLinks.tsx`, `components/LyricsPanel.tsx`, `app/styles/album.css` |
| W2-D Transport UI: bar, MiniPlayer, keys, visualiser | `components/player/NowPlayingBar.tsx`, `components/player/MiniPlayer.tsx`, `components/player/TransportKeys.tsx`, `components/player/NowPlayingTitle.tsx`, `components/Visualizer.tsx`, `app/styles/player.css`, `test/transport-keys.test.tsx`, `test/e2e/transport.spec.ts`, `test/e2e/playback.spec.ts` |
| W2-E Selector | `components/AiChat.tsx` |
| W2-F Samples | ⚑`components/SamplePage.tsx`, `components/SamplesExplorer.tsx`, `components/SamplesPanels.tsx`, `components/SamplesClient.tsx` |
| W2-G Chrome: navbar, hero, feature reel, sidebar | `components/Navbar.tsx`, `components/HeroSection.tsx`, `components/FeatureReel.tsx`, `components/Sidebar.tsx`, `app/styles/chrome.css`, `test/sidebar-focus.test.tsx`, `test/hero-gradient.test.tsx` |
| W2-H Crate, dock, flight, toasts | ⚑`components/FloatingDock.tsx`, ⚑`components/ExportSheet.tsx`, `components/CratePicker.tsx`, `components/CrateVideoSheet.tsx`, `components/CrateVideoFrame.tsx`, `lib/flyToCrate.ts`, `app/styles/dock.css`, `test/e2e/crate.spec.ts`, `test/e2e/export.spec.ts` |

**Wave 3: search, sweep, quests hookup (parallel)**

| Item | Owns |
|---|---|
| W3-A Search with one home per breakpoint | `components/ReleaseGrid.tsx` (extraction only), `components/SearchBar.tsx`, `components/GenreFilter.tsx`, `components/HeroSection.tsx` (reserved padding only), `app/styles/search.css`, `test/e2e/home.spec.ts` |
| W3-B Token sweep of the remaining files and /experience | `components/OnboardingQuiz.tsx`, `components/PhysicalMedia.tsx`, `components/CalabiYau.tsx`, `components/FormatPicker.tsx`, `components/PlaylistBuildOverlay.tsx`, `components/samples/flipTimeline.ts`, `components/three/*`, `app/experience/page.tsx`, `app/globals.css` |
| W3-C Quests surfaces adopt the queue and primitives | `components/quests/**` (as shipped by the quests workflow) |

**Wave 4: gate**

| Item | Owns |
|---|---|
| W4-A Calm gate, reduced-motion e2e, budget, lint to error | `test/e2e/calm.spec.ts`, `test/e2e/reduced-motion.spec.ts`, `test/e2e/fixtures/instrument.js`, `playwright.config.ts`, `scripts/check-first-load.mjs`, `package.json`, `eslint.config.mjs` |

**Interim states.** Between W2 and W3, the search block no longer animates: it jumps between two anchors. Every item ships green (`tsc`, vitest, lint, `next build`, its e2e).

The detailed spec for each item is in §7.1.

### 7.1 Item specs

**W1-1. Motion system, CSS hooks, busy flags, calm stage.**
- **`lib/motion.ts`**:
  - add `restDelta: 0.5, restSpeed: 8` to SPRING and SPRING_SOFT;
  - add a pure `springLinear(cfg, samples = 40)` that simulates the damped spring until |x−1| < 0.001 and |v| < 0.01, and returns `{ms, easing:"linear(…)"}`;
  - export `SPRING_CSS` and `SPRING_SOFT_CSS`, and `swap(reduced, dir: -1|0|1)` per §5.7.
- **`app/globals.css`**:
  - `:root` vars `--dur-instant/fast/base/slow`, `--ease-out/in/inout`, `--spring`, `--spring-ms`, and their reduce overrides;
  - `@layer components` `.press-key` (`@apply active:translate-y-px active:shadow-keyed` plus a transition of `var(--dur-instant)`), `.press-surface` (active bg white/6%, 120 ms) and `.ride-bar`;
  - delete the `pulseGlow`, `bubbleRise`, `tileFloat`, `rainbowPan`, `artSheen` and `auroraDrift` keyframes and their classes;
  - redefine `.glass*` as opaque deck at 95%.
- **`tailwind.config.ts`**: the durations, timing functions and z tokens (§4.1); drop `animate-pulse-glow`.
- **`lib/busy.ts`**: export `startBusyFlags(): () => void` (idempotent; §4.1).
- **`components/MotionRoot.tsx`**: `"use client"`; it renders `<MotionConfig reducedMotion="user">{children}</MotionConfig>` and calls `startBusyFlags()` in an effect.
- **`components/Ambient.tsx`** per §4.2, with `ambient.css` holding its styles and the pause rules.
- **`app/layout.tsx`** ⚑:
  - replace the four ambient mounts with `<Ambient/>`;
  - wrap PlayerProvider's children in `<MotionRoot>`;
  - import the 8 `app/styles/*.css` partials after `globals.css`; create them now, empty, each with a header naming its owner;
  - keep `<QuestEngine/>` and SyncBridge.
- **Deletions**: delete `Bubbles.tsx`, `FloatingObjects.tsx` and `ParticleField.tsx` (the layout is their only importer); strip `animate-pulse-glow` from ThemedBackground, which Ambient reuses for the gradient.
- **Hook imports**: PlaylistBuildOverlay and three/BassLoader switch their `useReducedMotion` import to `lib/motion`.
- **`eslint.config.mjs`**: add `no-restricted-syntax` at warn for `Property[key.name=/^(stiffness|damping|duration)$/][value.type="Literal"]` in `components/**`.

**W1-2. Player engine.** Implement §5.1–5.6 and §5.8–5.10 in the provider and its new lib modules.
- Split into an Actions context (stable) and a State context (memoised). `usePlayer()` returns the merged object.
- `lib/playerStore.ts` mirrors the committed `{id, baseId, playing, loading}` in a layout effect. `useTrackState` is a `useSyncExternalStore` with a primitive selector and a server snapshot of null.
- Add the SILENT_WAV / empty-src filter to `onPlay` and `onPause`.
- Make `play()` and `toggle()` ref-based: today `play` depends on `[current, hasAudio]` and `toggle` on `[hasAudio]`. Keep the prime → assign → play order, `reqId`, `primeToken` and the `describePlayFailure` paths byte-for-byte.
- Hold the queue, history and forward stack in refs. Derive `QueueInfo` into state.
- `ended` → `next()` per §5.2, and `audio.loop = mode === "loop" && !shuffle`.
- Media Session effect: `lib/mediaSession.ts`'s `syncMediaSession(state, actions)` and `clearMediaSession()`.
- Keyboard listener per §5.6.
- Preview cache, prefetch and abort per §5.8.
- `lib/events.ts`: add the two events from §6.
- ⚑ Keep `takeCountedListen`, `LISTEN_AFTER_S`, `emit("pulsar-listen-counted")` and `recordListen` untouched.

**W1-3. Shared hooks.**
- **`useCollectionState(id)`** keeps its signature, plus a `useCollectionMember` alias, rebuilt on `useSyncExternalStore`.
  - One window listener. On a change it re-reads only the tracked ids, diffs them against the previous snapshot, and notifies only the ids whose `fav` or `inList` changed (per-id listener sets).
  - The snapshot per id is a primitive.
- **`useIsTouch()`**: one shared `matchMedia("(hover: none)")` store with a server snapshot of false.
- **`useScrollLock`**: set `html[data-scroll-locked]` before pinning the body; remove it one rAF after `scrollTo(savedY)`; keep the iOS-safe technique and the ref count.
- **`useDialog`**: increment and decrement a module ref count that sets and clears `html[data-overlay]`; it must be cleared on every unmount path.
- **Tests**: a favourite change notifies 1 subscriber out of 60; useIsTouch has one listener for N hooks; the lock attribute ordering; the overlay ref count.

**W1-4. Sheet primitives.** `components/ui/Sheet.tsx` with `SidePanel`, `BottomSheet`, `ResponsivePanel` and `PanelViews` per §4.5 and §6.
- It uses `Portal`, `useDialog`, `useBackClose`, `useScrollLock` (BottomSheet only), and `SPRING`, `DUR` and the live `useReducedMotion` from `lib/motion`.
- Variants animate `transform: "translateX(100%)"` → `"translateX(0%)"` (the whole string), so Motion can use WAAPI. Drag uses an inner element's `y`.
- `lib/useMediaQuery.ts` is a shared `useSyncExternalStore` media-query store with a server snapshot of false.
- No Tailwind blur; z-panel, or z-modal when `coverBar` is set.
- **Tests**: Escape and back close it; focus returns; under reduce the variants are opacity-only; `PanelViews` Back pops the view before it closes the panel.

**W2-A. Grid.** Implement §4.3 in ReleaseGrid.
- One keyed grid with interleaved `SectionHeader`s (new component).
- `gridGrouping` without `detailOpen`.
- CSS columns through `lib/prepaint.ts`. ⚑ `layout.tsx`: a `<script dangerouslySetInnerHTML>` in `<head>` and `suppressHydrationWarning` on `<html>`.
- The attributes `data-cols`, `data-group`, `data-compact` and `data-detail`.
- Delete the `scrolling`/`atTop` state, the debounce, `gridControls` and both `animate={gridControls}`.
- Passive and conditional listeners; one pinch step per gesture.
- `lib/flipGrid.ts`: `measure(container, max=24)`, `play(first, {anchorId, reduced})`, using `getBoundingClientRect` on the `[data-release-id]` elements an IntersectionObserver tracks as in view. Album open and close and the pinch steps use it as in §4.3.
- Delete `transition-[padding] duration-500` and the `lg:pr-[50vw]` transition. CSS reserves the panel space instantly under `html[data-detail]`. The `.hero-inner` translate lives in `grid.css`.
- Frozen sizes (§4.3).
- `enter` flags for appended pages.
- `usePlayerActions()` only; no `usePlayer`.
- Register `setContextProvider(() => ({source: query ? "search" : "grid", label, items: filtered}))` and `setShufflePool(today's picker)`, without the `setVisualizing` call.
- `<Visualizer follow …>`.
- Listen for `pulsar-show-in-grid`: scroll the tile into view (instant under reduce) and add `.tile-pulse` for 900 ms.
- Delete the letterhead and FeatureReel block (W2-G moves FeatureReel into the hero).
- **Interim**: leave the search JSX, but remove its `layout` prop and spring and the `height:auto` animation, and compute `atTop` with an IntersectionObserver sentinel at y = 80.
- **Tests**: `grid.test.ts` (thresholds unchanged, `detailOpen` removed); `prepaint.test.ts` (the script equals the TS for widths 320–2560 × zoom −6..+6); `flip-grid.test.ts` (inverse transform maths, anchor delta, skips under reduce and when there is no previous rect).

**W2-B. Tiles and artwork.** Implement §4.3's tile, long-press and artwork rules in ReleaseCard and Artwork.
- ReleaseCard: props per §6; `useTrackState(release.id)` (base-id), `useCollectionMember`, `usePlayerActions().play`.
- The root is a plain div `.tile` with `data-release-id` and `data-current`; there is no Motion `initial`. `.tile-enter` applies when `enter` is set.
- The cover button is `.tile-btn`; overlay controls are `.tile-ctrl` / `.tile-ctrl-play`. The `inert` and `compact` logic moves to CSS.
- Long-press: held state at 450 ms, reveal on release, a capture-phase click guard on the tile root (clears on the next pointerdown or after 400 ms), and 8 px movement cancels.
- Heart and crate confirmations use `pop()`. The liquid-glass quick bar and play triangle become graphite keys with `press-key`. The `tileFloat` class goes.
- `tiles.css`: `.tile-btn:active{transform:scale(.96)}` with `html[data-scrolling] .tile-btn:active{transform:none}`, plus compact, held, enter and pulse.
- Artwork: a static J-card placeholder; `transition-opacity duration-base ease-out`; `loaded` set synchronously when the img is complete with `naturalWidth > 0` (ref callback); `lib/artCache.ts` is a module Set of decoded srcs, filled on load and consulted on mount.
- **`touch.spec.ts`**: long-press at the centre, (−60,+60) and (+60,−60) → no audio playing and no `[role=dialog]`; then a tap on the revealed play triangle plays.

**W2-C. Album sheet.** Implement §4.6.
- The shell becomes a `ResponsivePanel`; remove `key={release.id}`; content swaps in a crossfade.
- The Visualise CTA's loops move to `album.css` keyframes on `scaleY`, `translateX` and opacity, gated by `[data-playing=true]`, no-preference and not `html[data-hidden]`.
- The tracklist collapse loses its height animation.
- DSP rows: `press-surface`; remove the x stagger and PlatformLinks' `whileTap`.
- TrackRow: `useTrackState(display.id,{exact:true})`; `playFrom({source:"album", label: album.title, items, urls}, i)`; no backdrop blur.
- A "Play album" key: `playFrom(…, 0)` with `mode:"cont"`.
- Discography rows: `playFrom({source:"discography", label: artist, items}, i)`.
- LyricsPanel moves into a `PanelViews` push.
- The `useReducedMotion` import comes from `lib/motion`.

**W2-D. Transport UI.** Implement §5.4 and §5.7.
- New `TransportKeys` (variants `bar` / `barPhone` / `mini`) reading the actions and state.
- New `NowPlayingTitle` (art + title swap, the status line, an sr-only `role=status`).
- NowPlayingBar:
  - the desktop and phone layouts, with the LCD (label pos/len, time, LevelMeter, mode lamp, the FF/REW flash);
  - RiveDeck only at `xl:`;
  - the track button sized to its content;
  - the track menu rows from §5.4; it opens above the bar's left column and sets `html[data-bar-menu]`;
  - "Show in grid" emits `pulsar-show-in-grid`;
  - slide-only entrance with SPRING (whole `transform`); remove `backdrop-blur-xl`;
  - `data-crate-target="4"` on the desktop crate key and the phone art button.
- The Visualizer opens after the menu's `onExitComplete` and follows `current` (internal state, or the `follow` prop elsewhere).
- MiniPlayer: §5.4 layout with TransportKeys and NowPlayingTitle.
- Visualizer: defaults to Bars; pauses the preview only once a video starts; `follow` prop; tokens; no blur.
- `player.css`: the tray, lamp and LCD-flash styles.
- **Tests**: `transport-keys.test.tsx`; `e2e/transport.spec.ts` per §5.10; `playback.spec.ts` stays green ("Close player" is still on desktop).

**W2-E. Selector.** Implement §4.8's Selector rules in AiChat.
- Desktop modal through `sheet(reduced,false)` at z-modal; phone `BottomSheet coverBar`. Opaque deck at 95%; the scrim has no blur; the aurora is static (no `blur-3xl`, no animation).
- The chooser → chat/survey swap uses `PanelViews`.
- The scroll fix (§4.8).
- Result rows use `useTrackState` and `playFrom({source:"selector", label:"SELECTOR", items: turn.results}, i)`.
- Keep `<MiniPlayer/>` at the foot.
- Replace the 3 literal springs with SPRING / fadeUp; the hook import comes from `lib/motion`.

**W2-F. Samples.** Implement §4.8's Samples rules.
- SamplesExplorer becomes a `ResponsivePanel`, with list → breakdown as a `PanelViews` push. The opacity-only crossfade goes.
- SamplePage ⚑ (keep the quests edits):
  - chain keys use `playFrom({source:"samples", label:\`SAMPLES · ${title}\`, items: chain}, i)` and `useTrackState`;
  - rows get `press-surface`;
  - the `coversBar` prop decides the MiniPlayer;
  - as a standalone right-half panel on lg it ends at `--player-h`.
- SamplesPanels: `press-surface` and tokens.
- SamplesClient: the deep link renders the breakdown shell plus skeleton rows at once.

**W2-G. Chrome.** Implement §4.4's navbar, hero and sidebar rules.
- Navbar:
  - lg never hides; below lg it hides with hysteresis; opacity only under reduce;
  - it skips scroll handling while `data-scroll-locked` is set and for one rAF after;
  - delete the `pulsar-detail-open`, `crate-open` and `samples-open` padding listeners and the shuffle dwell;
  - opaque `bg-deck/90`, z-chrome, keep `inert`, crate key `data-crate-target="1"`.
- HeroSection: the H1 and subtitle in their final state (no blur, no y); wrap the content in `.hero-inner`; delete the padding listeners; render `<FeatureReel/>` in flow under the wordmark.
- FeatureReel per §4.4.
- Sidebar: `SidePanel side="left"`, scrim `bg-deck/60` with no blur, tokens.
- `chrome.css`: navbar hide and show.

**W2-H. Crate, dock, flight, toasts.** Implement §4.7.
- FloatingDock ⚑ (keep the quests edits):
  - the crate panel becomes a `ResponsivePanel`; Favourites becomes a tab;
  - Export and Video open as a stacked BottomSheet (phone) or a `PanelViews` push (lg); the `.crate-weave` height transition goes;
  - one phone crate key with `.ride-bar`, `press-key` and `data-crate-target="2"`;
  - delete the shuffle FAB, the Curator fly-in and the `navHidden` offset;
  - the crate panel header gets `data-crate-target="3"`;
  - cassettes use `useTrackState` and `playFrom` crate or favourites; add a "Play crate" key in CONT;
  - toasts are z-toast, `.ride-bar`, and anchored to the top under `html[data-overlay]` (`dock.css`);
  - the hover-scale goes.
- ExportSheet ⚑: hook import and tokens.
- CrateVideoSheet / CrateVideoFrame: tokens; no 460/34 entrance inside a sheet.
- CratePicker: `press-surface` rows; capture the source art rect at open.
- `lib/flyToCrate.ts`: the target selection and easing from §4.7.
- **e2e**: `crate.spec.ts` and `export.spec.ts` stay green (aria labels "Your crate…" and "Export N…" kept).

**W3-A. Search.** Implement §4.4's search rules.
- Extract `components/SearchBar.tsx` from ReleaseGrid; it keeps the grid's state through props. Delete the interim sentinel.
- Placement and behaviour per §4.4: phone `.ride-bar` dock with the ✦ key, the `visualViewport` keyboard lift, and fading under overlay or bar-menu; lg sticky band.
- GenreFilter becomes an anchored popover.
- Remove the hero's reserved bottom padding.
- `home.spec.ts` "search filters the grid" stays green.
- **Acceptance**: 0 px of search movement while scrolling; no overlap with row 1 at scrollY 1–79.

**W3-B. Token sweep and /experience.**
- Tokenise the remaining literal files.
- OnboardingQuiz: `whileTap` → `press-key`; its 9 loops → CSS or deleted.
- PlaylistBuildOverlay: 7 loops → CSS. CalabiYau: its loop → CSS or static under reduce.
- flipTimeline: GSAP eases → EASE cubic strings.
- /experience: the HUD only with `?debug`, a one-line footer.
- `globals.css`: remove dead utilities and keyframes.
- **Acceptance**: `grep -R "repeat: Infinity" components` → 0; lint warnings for motion literals → 0.

**W3-C. Quests hookup.** In `components/quests/**`:
- the quest "Play" calls `playFrom({source:"quest", label: quest.title, items: remaining listen steps, mode:"cont"}, 0)`;
- panels use `ResponsivePanel`; the tracker uses `.ride-bar` and sits left of the phone crate key;
- z tokens, no `repeat: Infinity`, lib/motion tokens.

Skip this item if the quests UI has not shipped.

**W4-A. Calm gate.**
- `test/e2e/fixtures/instrument.js`: port the audit's `runtime/instrument.js`, keeping:
  - the fake devtools hook that counts ReleaseCard renders and fiber mounts;
  - the layout-shift and longtask observers;
  - the travel probe (distinct per-frame rects);
  - `getAnimations` sampling;
  - a backdrop-filter census.
- `calm.spec.ts` asserts the §3 budgets: projects at 1280 and 390 touch, with and without reduce.
- `reduced-motion.spec.ts`: ≤ 2 positions for the sidebar, album sheet, Selector, crate, Samples, search, navbar and pinch HUD.
- `playwright.config.ts`: add a `phone` project (Chromium, 390×844, isMobile, hasTouch, DPR 3).
- `scripts/check-first-load.mjs` plus a `check:first-load` npm script: parse `next build` and fail if `/` First Load JS is over 316 kB.
- `eslint.config.mjs`: the motion-literal rule becomes an error.
- Use the React Profiler to confirm that crate open causes 0 card renders (R14).

## 8. Risks and mitigations

- **Collision with the quests workflow.** The six ⚑ files are shared. Start wave 1 only after quests merges, and rebase W1-2, W2-F, W2-H and both `layout.tsx` edits onto it.
- **The iOS audio unlock in PlayerProvider is fragile.**
  - Keep the prime → assign → play order and `reqId` / `primeToken`.
  - `player-retry.test.tsx` and `playback.spec` are the guards.
  - Lock-screen skips with no cached URL may still be blocked: show "Tap play".
- **The pre-paint script must match `computeCols`.** A shared constant and `prepaint.test.ts` guard it. A CSP added later would need a nonce for the script.
- **FLIP edge cases.** `content-visibility:auto` tiles off-screen have no rect, so only in-view tiles animate. The anchor scroll must override the global `scroll-behavior:smooth`. Test at 1024, 1280 and 1920.
- **Motion and WAAPI.** If Motion 12 does not run the whole-`transform` panel entrance as WAAPI (check with `getAnimations()` in W4-A), the entrance falls back to JS. With the main thread now free, that is acceptable.
- **Brand.** The cosmos atmosphere gets quieter: no particles, bubbles, drift, rainbow or glass. Review before/after screenshots at 390 and 1280 with the owner. The Walkman gains matte hardware, the LCD counter and turning reels.
- **IA changes that need sign-off**:
  - the search docked at the bottom on phone;
  - one FAB;
  - Shuffle, Crate and Close moved into the phone track menu;
  - the desktop navbar no longer hides;
  - tile sizes frozen per session;
  - CONT only from "Play all" keys or the lamp.
- **The iOS keyboard over a bottom-fixed field** needs the `visualViewport` lift. The fallback is a sticky row under the navbar.
- **The gate on this machine.** swiftshader and a shared CPU make fps noisy, so the gate asserts counts only. Paint-bound wins (glass, the Selector) still need a check on a real mid-range Android phone and an iPhone.

## 9. Verification protocol

1. Per item: `npx tsc --noEmit`, `npm test`, `npm run lint`, `next build` (`/` First Load ≤ 316 kB) and the item's e2e.
2. Per wave: re-run the audit matrix (`runtime/measure2.mjs` with COVERS=1, `loadvis.mjs`, `lpprobe.mjs`, `nudgeprobe.mjs`) and compare medians of 3 or more runs against §3.
3. At the end: W4-A's `calm.spec` and `reduced-motion.spec` are green in CI. Then take the screenshot set at 390×844 touch and 1280×800, with and without reduce, with every overlay open over a playing bar. Zero console errors.
