# The look: a record shop with the gravity switched off

What Pulsar is meant to feel like: late, quiet, a little nostalgic. Covers,
records and hand-written cassettes adrift in a dusk sky, with room around them.
References: the crate at the back of a shop, the inside of a cassette case,
cosmos.so's calm wall of pictures, the horizon from very high up.

It replaces the painted hi-fi front ("Walkman housing") that came before it.
The rules on motion in [`redesign.md`](redesign.md) §2 still hold.

## Parts

| Part | Where | Note |
|---|---|---|
| Seven skies | `app/styles/sky.css`, `lib/theme.ts` | five colours each (`--sky-top/mid/low/sun/cool`); everything else is mixed from them |
| Clouds, stars | `components/Ambient.tsx`, `public/sky/` | one fixed layer; `npm run motion:sky` redraws the pictures |
| Keys | `app/styles/controls.css` | `.play-key` cream, the one thing to press; `.alu-key` on the sky; `.deck-key` on a panel; `.pick` for a choice; `.well` for typing; `.on-art` over a cover |
| Panels | `components/ui/Sheet.tsx`, `.panel-sky` | floating, rounded, night with the horizon at the foot; no blur |
| Type | Archivo on its width axis | `.font-wide` at weight 300 for names; body at normal width; 13 px floor; sentence case |
| Colour as meaning | `app/globals.css` | peach: sound and "on"; lilac: information; butter: new; rose: loved, or going; aqua: done, connected; cream: paper |

## Things in three dimensions

`lib/orbit` holds everything drawn with three.js. No page imports it directly:
each asks `welcome()` (`lib/orbit/page.ts`) first, which says no on data saver,
on very small devices, and where the browser would have to draw WebGL on the
processor. Then the page keeps the photograph it already has, taken of the same
scene, so nothing is missing and nothing jumps.

| Scene | Class | Photograph |
|---|---|---|
| The home page's record and what drifts over it | `Orbit` in `lib/orbit/index.ts` | `public/sky/planet-*.avif` (`render-orbit.mjs`) |
| Clips: sleeves, records and tapes in one sky | `Space` in `lib/orbit/space.ts` | the cover itself |
| A mixtape on its own page | `Cassette` in `lib/orbit/cassette.ts` | `public/tapes/*.avif` (`render-tapes.mjs`) |
| The listening room's four | `Room` in `lib/room/index.ts` | `public/room/*.webp` (`render-room.mjs stills`) |

Each stage stops when it is off screen, hidden, or under a panel; draws thirty
frames a second when only drifting; and gives up pixels, then movement, if a
machine can't keep up. To look at the 3D on a machine with no graphics chip,
set `localStorage.pulsar_3d = "on"`.

## The listening room

`/listen` shows the song that is on, four ways. Each scene is a file in
`lib/room` with a `step(feed)` and a `view()`; `lib/room/index.ts` owns the
camera, the sky and the picture's finish (`finish.ts`: depth of field, bloom,
tone, edges).

| Scene | What it is | What the song does |
|---|---|---|
| Player (`current`) | The player opened out: battery, board, switches, numbers, sound, core, speaker. The electrons leave by the contact at each battery's flat end | A drum sets off a surge 1.5 seconds early, so it reaches the speaker on the beat. The horn of light over the grille is the last 2.5 seconds, spreading out. |
| Groove | A needle in a cut with a wall for each channel | The walls are cut from the song's own spectrum; what comes toward the needle is what comes next. |
| Sand | Grains on a driven brass plate, lacquered black (Chladni) | The pitch picks the figure, the loudness shakes it. |
| 4D (`fourth`) | The Hopf fibration: circles in a 4D sphere, cast into 3D | The beat turns it in planes that only exist in four dimensions. |

Songs are read ahead of time by `lib/beat`: a preview is decoded once, its beats
are found, and every scene asks what is happening *at the player's exact
position*, so nothing lags. A connected service won't give up its sound, so
there the scenes drift on `quiet.ts`, and the page says so. To film a seamless
loop: `PLAYWRIGHT=$(npm root -g)/playwright node scripts/motion/render-room.mjs film current out.mp4`.
Its camera, its captions and how long the shutter stays open are in
`scripts/motion/current-film.ts`.

Whatever is in a layer has to fit under the layer above it when the player is
shut (`SHUT`, `CELL`), or it comes through as the lid lifts.

## The crate in 3D

`/experience`: your own crate, on the label of a record, over the clouds. It is
there for a second, and then the gravity goes. A key puts it back on.

- `lib/shop/places.ts` is the arithmetic, with no three in it: where each sleeve
  stands, how they lean from a finger, the way back in over the rim, and where
  they float. `test/shop-places.test.ts` holds it to not passing one through
  another, or through the wood.
- `lib/shop/index.ts` is the scene, `lib/shop/crate.ts` the crate. The sky, the
  light and the vinyl are the listening room's.
- `components/three` puts it on a canvas and gives it physics and a finish. Each
  of those comes after it, and it works without them.
- `components/shop/CrateRoom.tsx` is the page. Everything in the scene can also
  be got at by keyboard, from a list that isn't drawn. Without a graphics chip
  the same records come up in `CrateFlip`.
- `?crate=<id>` or `?crate=favorites` picks what is in it. Empty, it lends some.

A link out of a panel that closes behind it is a `PanelLink`, not a `Link`.

## The back of the sleeve

`components/liner`: liner notes, printed in one dark ink on cream card, which
is the one large light thing in the place. The spine is on the right, because
that is where it goes when a sleeve is turned over, and it is the front's own
edge folded round. The ring is where the record has rubbed through. While a page
is being written the front rocks in somebody's hand; then it goes to edge-on
and the back comes the rest of the way round.

On a record's own page a back that is already printed is simply there, and turns
once as it comes up the screen (`Turning` in `LinerSection.tsx`). A plain back has
no prose: its songs in one column, what is filed beside it in the other.

## A station

The aerial (`RadioTower`, in aqua) means a station is on. On the bar, the reason
for a song follows the artist's name; a phone has no room for it there, so it
comes up over the bar for five seconds (`StationWhy`), and stays in the bar's
menu. Shuffle is off: a station is already in the order it was chosen.

## Weight

`lib/physics.ts`: what is thrown falls (`throwPath`), what is hit rings and
stops (`ring`, `knock`), and a record takes time to come up to speed
(`usePlatter`). The crate (`components/crate/CrateFlip.tsx`) flips, runs on and
settles. All of it stands still under reduced motion.

## Phones

Below 1024 px the ways around the site are tabs at the foot (`TabBar.tsx`),
the player stands on them, and Search comes up over both when asked for. Under
a panel the tabs step out and the player comes down: `--tabs-h`, `--bar-h` and
their sum `--player-h`, in `app/globals.css`.

## A bad connection

Pulsar is used on trains. Three rules, for anything that asks for something:

- **Nothing spins for ever.** Every request has a limit (`within` and `WAIT` in
  `lib/net.ts`), and what it was for says so when the limit passes. While a
  record is being looked up the play key is a stop: it can be called off.
- **Say which it was.** "No preview available" is only for a record that has
  none. No connection is "You’re offline. Tap play when you’re back", and a
  service that failed or never answered is "Didn’t load. Tap play to try
  again". The same goes for track lists, samples and searches: none, and
  nobody answered, are different sentences, and the second has a way to ask
  again.
- **A part that doesn't arrive is only that part.** Code that follows the page
  comes through `lazyPanel`, which keeps the page standing, tries again when the
  connection is back, and never throws. Don't use `next/dynamic` for it.

What was pressed during a gap of up to a minute and a half plays when the
connection returns. After that it waits to be pressed again, because music that
starts by itself is worse than none.

## The wall

Covers and nothing else, until a pointer rests on one: it lifts, its keys show,
and its name appears on the sky underneath. After a second and a half the
services join them. After three, the record slides out from behind the cover, as
whatever the visitor collects (`lib/format.ts`): vinyl, cassette, CD, floppy or
USB stick. `components/PhysicalMedia.tsx` places it, `.slip` in
`app/styles/tiles.css` moves it, and `npm run motion:objects` photographs the
objects into `public/objects`.

## Which song

Press a record and a preview of one song of it plays. The look-up knows which
(`song` from `/api/preview`, kept by `lib/heard.ts`), so everything that shows the
record says so: "Billie Eilish, playing LUNCH" on the bar and under a clip, the
song first where a phone cuts the line short, the song itself on the lock screen,
and its row lit in the track list. With a service connected it is the whole
record from the top, and none of this is said. `hear` is the line about that song
from the back of the sleeve; it closes a clip and sits under the song in the
track list.

## Clips

`/clips` is one record at a time, a few seconds each, a swipe apart.
`lib/clips/feed.ts` deals them (For you, Samples, By ear) and keeps the same
artist from coming round twice; `lib/clips/lines.ts` writes the caption;
the chat is the Selector (below) told which record is on, and
`lib/clips/answers.ts` answers its chips from the sleeve notes, and everything
else when there is no model. Samples plays the two records of a pair one after
the other. By ear plays one unnamed.

Previews are thirty seconds from a point nobody publishes, so a sample's
timestamp is written as a fact. Only a connected service can start there.

## The Selector

The person behind the counter (`components/selector`), on every page. It is
DeepSeek-V4.1-Flash-1214 with the whole shop in its head: every record with its
note, every tape, and the sample book with its timestamps, about 35,000 tokens,
the same for everybody so the host keeps it warm (`lib/dig/shop.ts`). It can only
name a record by a number it was given, so it can't recommend one that isn't
there.

- `POST /api/dig` streams one event a line: words, look-ups, records with a reason
  each, things done (`lib/dig/types.ts`). `lib/ai/converse.ts` runs the model:
  look-ups in parallel, pictures, and thinking for "Dig deeper".
- `lib/dig/tools.ts` is what it can look up and do. Asked how a record was made,
  it reads the record's article and Pulsar's own liner notes first (`read_about`).
  It plays, makes crates and opens pages. It deletes nothing, and a crate it makes can be undone.
- With no model, or a busy one, `lib/dig/context.ts` matches by keyword and says so.
- `request("pulsar-ai-ask", …)` opens it from anywhere, with a question, a record
  or a crate.

## Mixtapes

`lib/mixtapes.ts`: twelve tapes of twelve songs, two sides. To add one, add it
there and run `node scripts/motion/render-tapes.mjs <slug>` (it needs a
hand-writing font in `FONT`; `public/fonts/covered-by-your-grace.woff2` is it).
`test/mixtapes.test.ts` checks the lengths, that no song is on two tapes, that
years agree with the sample catalogue, and that the pictures exist.

## Records with no artwork

`lib/sleeve` prints one: a stock, four inks and a picture chosen by the record's
name and genre, so it is always the same sleeve. The page draws it as SVG and
text (`components/Artwork.tsx`), and `lib/sleeve/print.ts` puts the same thing
on a canvas for textures and video.

## What people take away

- Share cards (`lib/cards`, `/api/card`): drawn by Satori over
  `public/cards/sky-*.jpg` (`npm run motion:card-skies`). `npm run motion:cards`
  writes samples to `motion/out/cards`.
- The crate video (`remotion/`): the same sky, made in the visitor's browser or
  with `npm run motion:render`. The browser's renderer draws a subset of CSS: one
  linear gradient per element, no inset shadows, no z-index.
