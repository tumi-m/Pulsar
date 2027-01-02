"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import {
  AnimatePresence,
  animate,
  motion,
  useDragControls,
  useIsPresent,
  useMotionValue,
  type PanInfo,
  type Variants,
} from "motion/react";
import { Portal } from "@/components/Portal";
import { useDialog } from "@/lib/useDialog";
import { useBackClose } from "@/lib/useBackClose";
import { useScrollLock } from "@/lib/useScrollLock";
import { useIsDesktop } from "@/lib/useMediaQuery";
import { DUR, EASE, SPRING, useReducedMotion, type Reduced, type SwapDir } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * Pulsar's panel primitives (docs/redesign.md §4.5, §6).
 *
 *   SidePanel        lg: a column fixed from under the navbar (top-14) to the
 *                    top of the transport (`--player-h`). Slides in from its
 *                    side. No scrim, no scroll lock: the grid beside it stays
 *                    usable. `modal` adds a scrim and a focus trap for the
 *                    sidebar, which covers the page.
 *   BottomSheet      below lg: rises from the transport (or from the screen's
 *                    bottom over the bar, `coverBar`). Scrim, scroll lock,
 *                    drag-to-dismiss. `stack` layers it over another panel
 *                    (Export and Video over the crate).
 *   ResponsivePanel  one of the two, by the shared lg media query.
 *   PanelViews       push navigation inside a panel. Back and Escape pop
 *                    the view before they close the panel.
 *   PanelBackHost    the same Back wiring for a modal that is not one of
 *                    these panels (the Selector's desktop modal), so a
 *                    PanelViews inside it pops first and leaves no stale entry.
 *
 * Every one keeps the overlay wiring the app's panels already had — `Portal`
 * (escape `<main>`'s stacking context), `useDialog` (focus in, trap, focus
 * back, `html[data-overlay]`), `useBackClose` (Android Back, Escape) — so a
 * surface adopting it gets all three by construction rather than by
 * remembering.
 *
 * One element tree for both shells. A side column and a bottom sheet are the
 * same elements with different classes, so a ResponsivePanel that crosses lg
 * while open (a tablet rotating, a window resized) keeps its children: their
 * state, an input's draft, the list's scroll, the focused control. The new
 * shell takes its place at once; the entrance does not play again.
 *
 *   scrim    fixed, the whole screen down to the bar's top; opacity only.
 *            Rides the bar (`.ride-bar`) unless it covers it.
 *   layer    fixed inset-0, pointer-events none, the z rung. A sheet's layer
 *            rides the bar: when the transport appears under an open sheet,
 *            the sheet and its scrim glide up with it rather than jump.
 *     slide  the entrance and exit transform (Motion; nothing else writes it).
 *       dialog  role="dialog", the surface; a sheet's drag on its own `y`.
 *
 * Motion:
 *   - A panel's entrance animates the whole `transform` string
 *     ("translateX(100%)" → "translateX(0%)") on SPRING. Motion hands a
 *     `transform` animation to the compositor (WAAPI) as long as nothing else
 *     on the element writes a transform, which is why the drag lives on an
 *     inner element (its own `y`) and never on the one that slides.
 *   - Reduced motion: opacity only, at DUR.instant. Nothing travels.
 *   - No backdrop blur anywhere: the surfaces are opaque deck at 95%, and the
 *     scrim is a flat `bg-deck/60`.
 *   - No Motion `whileTap` or focus-triggered reveal: press feedback is CSS.
 *
 * Panels never cover the transport, except a `coverBar` sheet (the Selector
 * on a phone, which carries its own MiniPlayer).
 */

/* ── variants ─────────────────────────────────────────────────────
   Exported for the tests: the reduced forms must be opacity-only. */

const fadeOnly: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: DUR.instant } },
  exit: { opacity: 0, transition: { duration: DUR.instant } },
};

/** SidePanel: in from its own edge, on SPRING, as one `transform` string. */
export function sidePanelVariants(reduced: Reduced, side: "left" | "right" = "right"): Variants {
  if (reduced) return fadeOnly;
  const off = side === "left" ? "translateX(-100%)" : "translateX(100%)";
  return {
    hidden: { transform: off },
    show: { transform: "translateX(0%)", transition: SPRING },
    exit: { transform: off, transition: SPRING },
  };
}

/** BottomSheet: up from below its own height, on SPRING, as one `transform` string. */
export function bottomSheetVariants(reduced: Reduced): Variants {
  if (reduced) return fadeOnly;
  return {
    hidden: { transform: "translateY(100%)" },
    show: { transform: "translateY(0%)", transition: SPRING },
    exit: { transform: "translateY(100%)", transition: SPRING },
  };
}

/** The scrim only ever fades. Under reduce it is a state change at DUR.instant. */
export function scrimVariants(reduced: Reduced): Variants {
  if (reduced) return fadeOnly;
  return {
    hidden: { opacity: 0 },
    show: { opacity: 1, transition: { duration: DUR.base, ease: EASE.out } },
    exit: { opacity: 0, transition: { duration: DUR.fast, ease: EASE.in } },
  };
}

/** How far a pushed view travels. Enough to read as direction, not as a slide. */
const VIEW_SHIFT = 24;
const isDir = (d: unknown): d is SwapDir => d === -1 || d === 0 || d === 1;

/**
 * PanelViews: a push arrives from +24 px as the old view leaves to −24 px;
 * a pop mirrors it; `dir` 0 crossfades in place. The resolvers read Motion's
 * `custom`, so a view that is already leaving takes the latest direction
 * rather than the one it arrived with (as `swap()` in lib/motion does).
 */
export function panelViewVariants(reduced: Reduced, dir: SwapDir = 1): Variants {
  if (reduced) return fadeOnly;
  const pick = (custom: unknown): SwapDir => (isDir(custom) ? custom : dir);
  // `+ 0` folds −0 into 0.
  const at = (d: number) => `translateX(${d * VIEW_SHIFT + 0}px)`;
  return {
    hidden: (custom: unknown) => ({ opacity: 0, transform: at(pick(custom)) }),
    show: {
      opacity: 1,
      transform: at(0),
      transition: { duration: DUR.base, ease: EASE.out },
    },
    exit: (custom: unknown) => ({
      opacity: 0,
      transform: at(-pick(custom)),
      transition: { duration: DUR.fast, ease: EASE.in },
    }),
  };
}

/* ── drag to dismiss ───────────────────────────────────────────── */

/** Seconds of the release velocity that count as distance already travelled. */
const DISMISS_PROJECTION_S = 0.25;
/** The share of the sheet's height a drag (plus its projection) must pass. */
const DISMISS_FRACTION = 0.35;

/**
 * Whether a released drag closes the sheet: the offset plus a quarter-second
 * of its velocity has to pass 35% of the sheet's height. A short, fast flick
 * commits; a long, slow drag that stops short springs back.
 */
export function shouldDismiss(offsetY: number, velocityY: number, height: number): boolean {
  if (!(height > 0) || !(offsetY > 0)) return false;
  return offsetY + velocityY * DISMISS_PROJECTION_S > DISMISS_FRACTION * height;
}

/** Inside a drag zone, these keep their own press: a close key isn't a handle. */
const NOT_A_HANDLE = "button, a[href], input, select, textarea, [role='button'], [data-no-drag]";

/* ── Back and Escape: views first, then the panel ─────────────────

   A panel holds ONE history entry (useBackClose). PanelViews registers its
   "pop" here; the panel's Back / Escape handler pops the innermost view
   instead of closing while there is one.

   Why one entry rather than one per view: two entries closed in the same
   commit (the panel's ✕ pressed while a view is pushed) can't both be taken
   back off — `history.back()` is asynchronous, so the second cleanup still
   sees the first one's state and leaves its entry behind, and the visitor's
   next Back press does nothing. With one entry, a Back that pops a view has
   used it up, so the panel arms a fresh one (`arm`); an Escape pop leaves it
   in place.

   The same holds for a modal that hosts PanelViews but is not one of these
   panels: it wraps its content in PanelBackHost instead of calling
   useBackClose itself, so there is still one entry. */

interface PanelBack {
  /** Register a view's pop. Returns its removal. The innermost registered pop runs first. */
  push(pop: () => void): () => void;
}

const PanelBackContext = createContext<PanelBack | null>(null);

/** Holds the panel's history entry while it is mounted (see above). */
function BackEntry({ onBack }: { onBack: (byBack: boolean) => void }) {
  useBackClose(true, onBack);
  return null;
}

interface Back {
  back: PanelBack;
  /** The history entry, while open. Render it once, beside the content. */
  entry: ReactNode;
}

/** One re-armable history entry, and the pop stack the views register on. */
export function usePanelBack(open: boolean, onClose: () => void): Back {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const pops = useRef<Array<() => void>>([]);
  const [arm, setArm] = useState(0);

  const onBack = useCallback((byBack: boolean) => {
    const pop = pops.current[pops.current.length - 1];
    if (!pop) {
      onCloseRef.current();
      return;
    }
    pop();
    // Back has used the entry up; Escape hasn't.
    if (byBack) setArm((n) => n + 1);
  }, []);

  const back = useMemo<PanelBack>(
    () => ({
      push(pop) {
        pops.current.push(pop);
        return () => {
          const i = pops.current.lastIndexOf(pop);
          if (i !== -1) pops.current.splice(i, 1);
        };
      },
    }),
    []
  );

  const entry = open ? <BackEntry key={arm} onBack={onBack} /> : null;
  return { back, entry };
}

export interface PanelBackHostProps {
  /** Whether the host is open. Default true, for a host mounted only while open. */
  open?: boolean;
  /** Back or Escape with no view left to pop. */
  onClose: () => void;
  children?: ReactNode;
}

/**
 * Back and Escape for a modal that is not a SidePanel, BottomSheet or
 * ResponsivePanel but holds a PanelViews (the Selector's desktop modal, whose
 * chooser → chat is a push). Use it in place of the modal's own
 * `useBackClose`: it holds the one history entry, Back and Escape pop the
 * innermost view before they call `onClose`, and closing the modal while a
 * view is pushed leaves history as it was before it opened.
 *
 * A PanelViews outside both a panel and a host falls back to an entry of its
 * own, which is only safe when nothing else closes in the same commit.
 */
export function PanelBackHost({ open = true, onClose, children }: PanelBackHostProps) {
  const { back, entry } = usePanelBack(open, onClose);
  return (
    <>
      {entry}
      <PanelBackContext.Provider value={back}>{children}</PanelBackContext.Provider>
    </>
  );
}

/** Something open inside a panel that is not a view of it, a menu say: Back and Escape shut that first. */
export function BackStep({ onBack }: { onBack: () => void }) {
  const panel = useContext(PanelBackContext);
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  }, [onBack]);
  useEffect(() => panel?.push(() => latest.current()), [panel]);
  return null;
}

interface Wiring extends Back {
  ref: RefObject<HTMLDivElement | null>;
}

function usePanelWiring(
  open: boolean,
  onClose: () => void,
  { modal, lock, focusKey }: { modal: boolean; lock: boolean; focusKey?: string | number | null }
): Wiring {
  useScrollLock(open && lock);
  // `Portal` renders nothing until its own mount effect, so a panel that is
  // open on its very first render (a deep link) has no element yet when
  // useDialog's effect runs: no focus in, no trap, and that effect never runs
  // again. Hold the dialog wiring back until the portal is there.
  const [portalReady, setPortalReady] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot mount flag, as Portal's own
  useEffect(() => setPortalReady(true), []);
  // One dialog element for the panel's whole life, whichever shell it is in,
  // so the opener it captured on open is still the one it gives focus back to.
  const ref = useDialog<HTMLDivElement>(open && portalReady, { modal, focusKey });
  return { ref, ...usePanelBack(open, onClose) };
}

/** The wiring's history entry, the views context and the portal, around a surface. */
function PanelFrame({ wiring, children }: { wiring: Wiring; children: ReactNode }) {
  return (
    <>
      {wiring.entry}
      <PanelBackContext.Provider value={wiring.back}>
        <Portal>{children}</Portal>
      </PanelBackContext.Provider>
    </>
  );
}

/* ── props ─────────────────────────────────────────────────────── */

interface PanelBaseProps {
  open: boolean;
  onClose: () => void;
  /** The dialog's accessible name. */
  label: string;
  children?: ReactNode;
  /** Classes for the panel surface (the `role="dialog"` element). */
  className?: string;
  /** Inline style for the panel surface. */
  style?: CSSProperties;
  id?: string;
  /** useDialog's `focusKey`: change it when the panel's content swaps and focus should enter again. */
  focusKey?: string | number | null;
  /** After the exit animation, once the panel has left the DOM. */
  onExitComplete?: () => void;
}

export interface SidePanelProps extends PanelBaseProps {
  /** Which edge it is fixed to and slides from. Default "right". */
  side?: "left" | "right";
  /** CSS width. Default "50vw", the right half the album push reserves. */
  width?: string;
  /** CSS top. Default "3.5rem" (`top-14`): under the navbar. */
  top?: string;
  /**
   * A scrim (`bg-deck/60`, no blur), a focus trap, `aria-modal` and, below
   * lg, the scroll lock. For the sidebar, which covers the page rather than
   * sitting beside it. Default false.
   */
  modal?: boolean;
}

export interface BottomSheetProps extends PanelBaseProps {
  /** Cover the transport: bottom at 0 rather than `--player-h`, at z-modal. */
  coverBar?: boolean;
  /** Layer over another open panel (Export and Video over the crate): z-modal. */
  stack?: boolean;
  /**
   * Drag down to dismiss, from the grab handle or any `[data-sheet-drag]`
   * element inside the sheet (give those `touch-none`). Default true.
   */
  dragToDismiss?: boolean;
  /** CSS height, clamped to the space above the transport. Default "72dvh"; "auto" fits the content. */
  height?: string;
}

export type ResponsivePanelProps = SidePanelProps &
  Pick<BottomSheetProps, "coverBar" | "stack" | "dragToDismiss" | "height">;

/* ── the surface ───────────────────────────────────────────────── */

/* `focus-visible:outline-none`: useDialog focuses the panel itself when it
   has no controls yet, and the app's global :focus-visible ring around a
   whole panel marks nothing a visitor can act on. Its controls keep theirs. */
const SURFACE =
  "panel-sky pointer-events-auto flex min-h-0 flex-col overflow-hidden border-white/[0.13] text-ink outline-none focus-visible:outline-none";
const SHADOW = "shadow-[0_20px_70px_rgb(4_2_16/0.6)]";

type Shell = "side" | "sheet";

/** A shell change arrives where it is: the new target, with no travel. */
const IN_PLACE = { type: false } as const;

function arriveInPlace(v: Variants): Variants {
  return { ...v, show: { ...(v.show as Record<string, unknown>), transition: IN_PLACE } } as Variants;
}

interface SurfaceProps
  extends PanelBaseProps,
    Pick<SidePanelProps, "side" | "width" | "top">,
    Pick<BottomSheetProps, "coverBar" | "stack" | "dragToDismiss" | "height"> {
  shell: Shell;
  /** Side shell: a scrim and aria-modal. A sheet always has both. */
  modal: boolean;
  dialogRef: RefObject<HTMLDivElement | null>;
}

/**
 * Both shells, as one element tree (see the header). Only classes, inline
 * geometry, variants and the drag change with `shell`, so crossing the
 * breakpoint re-styles the panel rather than replacing it.
 */
function PanelSurface({
  shell,
  open,
  onClose,
  label,
  children,
  className,
  style,
  id,
  onExitComplete,
  side = "right",
  width = "50vw",
  top = "3.5rem",
  modal,
  coverBar = false,
  stack = false,
  dragToDismiss = true,
  height = "72dvh",
  dialogRef,
}: SurfaceProps) {
  const reduced = useReducedMotion();
  const sheet = shell === "sheet";
  const y = useMotionValue(0);
  const controls = useDragControls();
  // Motion measures whatever can be dragged the moment it is there, which for a
  // sheet was in the middle of the tap that opened it, with all of it still to
  // be laid out. So it can be dragged from when a finger first takes hold of it.
  const [held, setHeld] = useState(false);
  if (held && !open) setHeld(false);

  // The layer is mounted while the panel is open or still leaving, and only
  // then: a closed panel leaves nothing in <body>.
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);

  // A shell change while open is not an entrance. The slide takes the new
  // shell's resting transform at once, and a scrim that the new
  // shell adds is simply there. Reset when the panel closes, so the next
  // opening enters as usual.
  const [shown, setShown] = useState({ shell, inPlace: false });
  if (shown.shell !== shell) setShown({ shell, inPlace: open });
  else if (!open && shown.inPlace) setShown({ shell, inPlace: false });
  const inPlace = shown.inPlace;

  // Each opening, and each change of shell, starts the drag from rest.
  useEffect(() => {
    if (open) y.set(0);
  }, [open, shell, y]);

  // `.ride-bar` glides the layer when the bar arrives or leaves. A change of
  // shell toggles the class too, and that must not glide: a sheet that takes
  // the place of a side column would otherwise rise by the bar's height after
  // it appeared. Resolve the new transform with no transition before paint.
  const rides = sheet && !coverBar;
  const layerRef = useRef<HTMLDivElement | null>(null);
  const lastRides = useRef(rides);
  useLayoutEffect(() => {
    if (lastRides.current === rides) return;
    lastRides.current = rides;
    const el = layerRef.current;
    if (!el) return;
    el.style.transition = "none";
    void getComputedStyle(el).transform;
    el.style.transition = "";
  }, [rides]);

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!sheet || !dragToDismiss) return;
    const target = e.target as Element | null;
    const zone = target?.closest("[data-sheet-drag]");
    if (!zone || !e.currentTarget.contains(zone)) return;
    if (target?.closest(NOT_A_HANDLE)) return;
    if (!held) flushSync(() => setHeld(true));
    controls.start(e);
  };

  const onDragEnd = (_e: unknown, info: PanInfo) => {
    const h = dialogRef.current?.offsetHeight ?? 0;
    if (shouldDismiss(info.offset.y, info.velocity.y, h)) {
      // Leave it where the finger let go: the exit carries on from there.
      onClose();
      return;
    }
    if (reduced) y.set(0);
    else animate(y, 0, SPRING);
  };

  const layer = sheet && (coverBar || stack) ? "z-modal" : "z-panel";
  const scrim = sheet || modal;
  // `.ride-bar`'s transform, on the bar's own curve: the bar's first
  // appearance is SPRING (§5.7), and a sheet's edge or the scrim's sits right
  // on its top, where DUR.base EASE.out would lead it by up to 26 px of bare
  // page. While a panel is open the other riders (toasts, the crate key, the
  // docked search) have moved or faded, so nothing rides beside it on the
  // other curve. Reduce makes --spring-ms 0ms: the panel steps with the bar.
  const ride = "on-bar ride-bar duration-spring ease-spring";
  const base = sheet ? bottomSheetVariants(reduced) : sidePanelVariants(reduced, side);
  const slide = inPlace ? arriveInPlace(base) : base;
  const left = side === "left";

  // Never taller than the room above the transport (and below the notch).
  const room = coverBar
    ? "calc(100dvh - env(safe-area-inset-top, 0px))"
    : "calc(100dvh - var(--player-h, 0px) - env(safe-area-inset-top, 0px))";
  // The home indicator only needs clearing where the sheet reaches the
  // screen's bottom: always over the bar, and with no bar loaded.
  const safeBottom = coverBar
    ? "env(safe-area-inset-bottom, 0px)"
    : "max(0px, calc(env(safe-area-inset-bottom, 0px) - var(--player-h, 0px)))";

  return (
    <>
      <AnimatePresence>
        {open && scrim && (
          <motion.button
            key="scrim"
            type="button"
            tabIndex={-1}
            aria-label={`Close ${label}`}
            variants={scrimVariants(reduced)}
            initial={inPlace ? false : "hidden"}
            animate="show"
            exit="exit"
            onClick={onClose}
            // Opacity is all Motion writes here, so `.ride-bar` owns the
            // transform: the scrim's bottom edge glides with the bar's top.
            className={cn("fixed inset-0 cursor-default bg-deck/60", layer, !(sheet && coverBar) && ride)}
            data-panel-scrim=""
          />
        )}
      </AnimatePresence>
      {/* Under the bar: the sheet's own ground carries on to the screen's foot,
          so the player floats over the sheet rather than over the wall. */}
      <AnimatePresence>
        {open && sheet && !coverBar && (
          <motion.div
            key="foot"
            aria-hidden
            variants={scrimVariants(reduced)}
            initial={inPlace ? false : "hidden"}
            animate="show"
            exit="exit"
            className="sheet-foot on-bar"
          />
        )}
      </AnimatePresence>
      {present && (
        <div
          ref={layerRef}
          // A riding layer's bottom edge is the bar's top, so clipping here
          // has a sheet rise from behind the transport (and a drag sink
          // behind it) instead of passing over it on the way.
          // `clip`, never `hidden`: a hidden box is still a scroll container,
          // the off-screen slide is its overflow, and useDialog's focus (one
          // frame into the entrance) scrolls it into view — the slide jumps
          // to rest at once and the compositor's frames overshoot. Where
          // `clip` isn't supported (Safari < 16) nothing clips: the sheet
          // passes over the bar's top edge on its way, and nothing scrolls.
          className={cn("on-bar pointer-events-none fixed inset-0 overflow-clip", layer, rides && ride)}
          data-panel-layer={shell}
        >
          <AnimatePresence
            onExitComplete={() => {
              setPresent(false);
              onExitComplete?.();
            }}
          >
            {open && (
              // The slide: its transform is Motion's alone (WAAPI), never the drag's.
              <motion.div
                key="panel"
                variants={slide}
                initial="hidden"
                animate="show"
                exit="exit"
                className={cn(
                  "absolute",
                  sheet ? "inset-x-0 bottom-0" : left ? "left-0 py-3 pl-3" : "right-0 pb-3 pr-3 pt-2"
                )}
                // The column floats: its margin is padding here, so the slide
                // still leaves by exactly its own width and the wall makes
                // room for the whole of it.
                style={sheet ? undefined : { top, bottom: "var(--player-h, 0px)", width, maxWidth: "100vw" }}
                data-panel-slide=""
              >
                {/* Its shadow, on a piece of its own. On the dialog itself it was
                    painted again, all of it, for every frame of anything that
                    moved inside: four 3px bars cost more than the rest of the page. */}
                <motion.div
                  aria-hidden
                  style={{ y }}
                  className={cn(
                    SHADOW,
                    "pointer-events-none absolute rounded-[28px]",
                    sheet ? "inset-0 rounded-b-none" : left ? "bottom-3 left-3 right-0 top-3" : "bottom-3 left-0 right-3 top-2"
                  )}
                />
                {/* The dialog: the same element in both shells. A sheet drags it on its own `y`. */}
                <motion.div
                  ref={dialogRef}
                  id={id}
                  role="dialog"
                  aria-modal={scrim}
                  aria-label={label}
                  data-panel={shell}
                  data-side={sheet ? undefined : side}
                  drag={held ? "y" : false}
                  // Having these is enough for Motion to measure it.
                  dragControls={held ? controls : undefined}
                  dragListener={false}
                  dragConstraints={{ top: 0 }}
                  dragElastic={0}
                  dragMomentum={false}
                  onDragEnd={onDragEnd}
                  onPointerDown={startDrag}
                  className={cn(
                    SURFACE,
                    "relative",
                    sheet
                      ? "rounded-t-[28px] border border-b-0"
                      : "h-full rounded-[28px] border",
                    className
                  )}
                  style={{ y, ...(sheet ? { height, maxHeight: room } : null), ...style }}
                >
                  {sheet && dragToDismiss && (
                    <div data-sheet-drag="" aria-hidden className="flex-shrink-0 cursor-grab touch-none py-2">
                      <div className="mx-auto h-1 w-10 rounded-full bg-ink/25" />
                    </div>
                  )}
                  {children}
                  {sheet && <div aria-hidden className="flex-shrink-0" style={{ height: safeBottom }} />}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </>
  );
}

/* ── public panels ─────────────────────────────────────────────── */

/** A side column (lg). No scrim and no scroll lock unless `modal`. */
export function SidePanel(props: SidePanelProps) {
  const { open, onClose, focusKey, modal = false } = props;
  const wiring = usePanelWiring(open, onClose, { modal, lock: modal, focusKey });
  return (
    <PanelFrame wiring={wiring}>
      <PanelSurface {...props} shell="side" modal={modal} dialogRef={wiring.ref} />
    </PanelFrame>
  );
}

/** A sheet from the bottom (below lg). Modal: scrim, focus trap, scroll lock. */
export function BottomSheet(props: BottomSheetProps) {
  const { open, onClose, focusKey } = props;
  const wiring = usePanelWiring(open, onClose, { modal: true, lock: true, focusKey });
  return (
    <PanelFrame wiring={wiring}>
      <PanelSurface {...props} shell="sheet" modal dialogRef={wiring.ref} />
    </PanelFrame>
  );
}

/**
 * A SidePanel at lg and up, a BottomSheet below, from the one shared
 * `(min-width: 1024px)` store. The wiring (history entry, focus, lock) is
 * held here once and the surface is one element tree, so crossing the
 * breakpoint with the panel open re-styles it in place: no close, no new
 * history entry, no replayed entrance, and the children keep their state.
 */
export function ResponsivePanel(props: ResponsivePanelProps) {
  const desktop = useIsDesktop();
  const { open, onClose, focusKey, modal = false } = props;
  const isModal = desktop ? modal : true;
  const wiring = usePanelWiring(open, onClose, { modal: isModal, lock: isModal, focusKey });
  return (
    <PanelFrame wiring={wiring}>
      <PanelSurface {...props} shell={desktop ? "side" : "sheet"} modal={modal} dialogRef={wiring.ref} />
    </PanelFrame>
  );
}

/* ── in-panel navigation ───────────────────────────────────────── */

export interface PanelViewsProps {
  /** Identifies the view on show. A new key pushes or pops to it. */
  viewKey: string | number;
  /** 1 = push (in from the right), -1 = pop (in from the left), 0 = crossfade in place. */
  dir: SwapDir;
  children: ReactNode;
  /**
   * Pop back to the previous view. Pass it while there is a view to pop
   * (omit it on the root view): Back and Escape then call it instead of
   * closing the panel.
   */
  onBack?: () => void;
  /** Classes for the container. It is a one-cell grid, `flex-1` in a flex column. */
  className?: string;
}

/**
 * Push navigation inside a panel: list → breakdown, chooser → chat,
 * crate → export, album → lyrics. The views share one grid cell, so the
 * arriving and leaving view overlap without absolute positioning, and the
 * leaving one is `inert` while it goes.
 *
 * Inside a SidePanel, BottomSheet or ResponsivePanel it needs nothing else.
 * Inside any other modal (the Selector's desktop `sheet()` modal), wrap the
 * modal's content in `PanelBackHost` and drop the modal's own `useBackClose`:
 * a modal entry plus a view entry closed in one commit leave one behind.
 */
export function PanelViews({ viewKey, dir, children, onBack, className }: PanelViewsProps) {
  const reduced = useReducedMotion();
  const panel = useContext(PanelBackContext);
  const container = useRef<HTMLDivElement | null>(null);

  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);
  const pop = useCallback(() => onBackRef.current?.(), []);
  const canPop = Boolean(onBack);

  // Inside a panel or a PanelBackHost: its one Back / Escape entry pops this first.
  useEffect(() => {
    if (!canPop || !panel) return;
    return panel.push(pop);
  }, [canPop, panel, pop]);
  // Outside both: hold a history entry of its own. A modal that can close
  // while a view is pushed must host this in PanelBackHost instead, or its
  // entry and this one close in one commit and one of them is left behind.
  useBackClose(canPop && !panel, pop);

  // A new view takes focus from the one leaving (if focus was there), so a
  // keyboard or screen-reader visitor lands in what they just opened.
  // Keyed on the last view seen, not a "first run" flag: StrictMode's second
  // mount effect must not read as a navigation.
  const shown = useRef(viewKey);
  useEffect(() => {
    if (shown.current === viewKey) return;
    shown.current = viewKey;
    const box = container.current;
    if (!box) return;
    const active = document.activeElement;
    if (active && active !== document.body && !box.contains(active)) return;
    const view = [...box.querySelectorAll<HTMLElement>(":scope > [data-view]")].find(
      (el) => el.dataset.view === String(viewKey)
    );
    if (!view) return;
    const target = view.querySelector<HTMLElement>("[data-dialog-autofocus]") ?? view;
    target.focus({ preventScroll: true });
  }, [viewKey]);

  return (
    <div
      ref={container}
      // `overflow-clip`, not hidden: the arriving view is 24 px off to the
      // side, and focus landing in it mid-push (a `focusKey` change) would
      // otherwise scroll this box sideways under the animation.
      className={cn(
        "relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-clip",
        className
      )}
    >
      <AnimatePresence initial={false} custom={dir}>
        <PanelView key={viewKey} viewKey={viewKey} dir={dir} reduced={reduced}>
          {children}
        </PanelView>
      </AnimatePresence>
    </div>
  );
}

function PanelView({
  viewKey,
  dir,
  reduced,
  children,
}: {
  viewKey: string | number;
  dir: SwapDir;
  reduced: Reduced;
  children: ReactNode;
}) {
  const present = useIsPresent();
  return (
    <motion.div
      data-view={String(viewKey)}
      tabIndex={-1}
      inert={!present}
      custom={dir}
      variants={panelViewVariants(reduced, dir)}
      initial="hidden"
      animate="show"
      exit="exit"
      // Focused on arrival so Tab continues from here; the view isn't a
      // control, so no ring (its controls keep theirs).
      className="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col outline-none focus-visible:outline-none"
    >
      {children}
    </motion.div>
  );
}
