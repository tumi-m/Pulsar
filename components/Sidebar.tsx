"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { AudioLines, Box, CassetteTape, Check, CloudUpload, Heart, ListChecks, Orbit, X } from "lucide-react";
import { Segmented } from "./Segmented";
import { useSheetModule } from "@/lib/useSheetModule";
import { useAtHome } from "@/lib/useAtHome";
import { PanelLink } from "@/components/ui/PanelLink";
import { afterClose } from "@/lib/useBackClose";
import { onRequest, request } from "@/lib/events";
import { useQuests } from "@/lib/quests/store";
import { doneCount, trackedQuest } from "@/lib/quests/track";
import { CrateIcon } from "./CrateIcon";
import { FORMATS, loadFormat, saveFormat, type MediaFormat } from "@/lib/format";
import { THEMES, loadTheme, saveTheme } from "@/lib/theme";
import { getFavorites, getPlaylist } from "@/lib/collection";
import { useSfxEnabled } from "@/lib/sfx";
import { onAuthChange, onSyncStatus, signInWithEmail, signOut, syncConfigured, syncStatus } from "@/lib/sync";
import {
  loadAiMode,
  saveAiMode,
  SHOW_TYPES,
  loadShowType,
  saveShowType,
  type AiMode,
  type ShowType,
} from "@/lib/settings";

/**
 * Left slide-in sidebar — the hub for Crates, look & feel (format),
 * Theme, and Taste. Opens on the "pulsar-toggle-sidebar" event fired by
 * the navbar menu button.
 */
/**
 * A labelled group in the menu. Module level on purpose: defined inside
 * Sidebar it would be a new component type on every render, and typing in the
 * sign-in field would remount the field and lose focus on each key.
 */
function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-white/10 px-5 py-6">
      <h3 className="mb-3 text-[16px] font-semibold [font-stretch:108%]">{label}</h3>
      {children}
    </section>
  );
}

const AI = [
  { id: "chat", label: "Chat" },
  { id: "survey", label: "Picture quiz" },
] as const;
const FORMAT_OPTIONS = FORMATS.map((f) => ({ id: f.id, label: f.label, hint: f.blurb }));

export function Sidebar() {
  const [open, setOpen] = useState(false);
  const sheet = useSheetModule();
  const atHome = useAtHome();
  const quests = useQuests();
  const quest = trackedQuest(quests);
  const [format, setFormat] = useState<MediaFormat>("vinyl");
  const [themeId, setThemeId] = useState("nebula");
  const [aiMode, setAiMode] = useState<AiMode>("chat");
  const [showType, setShowType] = useState<ShowType>("all");
  const [counts, setCounts] = useState({ fav: 0, crate: 0 });
  const [syncUser, setSyncUser] = useState<string | null>(null);
  const synced = useSyncExternalStore(onSyncStatus, syncStatus, syncStatus);
  const [email, setEmail] = useState("");
  const [emailState, setEmailState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [sounds, setSounds] = useSfxEnabled();

  const refresh = () => setCounts({ fav: getFavorites().length, crate: getPlaylist().length });

  useEffect(() => {
    setFormat(loadFormat());
    setThemeId(loadTheme().id);
    setAiMode(loadAiMode());
    setShowType(loadShowType());
    refresh();
    const toggle = () => setOpen((v) => !v);
    const change = () => refresh();
    const offToggle = onRequest("pulsar-toggle-sidebar", toggle);
    const onType = (e: Event) => setShowType((e as CustomEvent<ShowType>).detail);
    window.addEventListener("pulsar-collection-change", change);
    window.addEventListener("pulsar-type-change", onType);
    // Sync auth state (only when Supabase is configured).
    const offAuth = onAuthChange(setSyncUser);
    return () => {
      offAuth();
      offToggle();
      window.removeEventListener("pulsar-collection-change", change);
      window.removeEventListener("pulsar-type-change", onType);
    };
  }, []);

  const sendLink = async () => {
    if (!email.trim() || !email.includes("@")) return;
    setEmailState("sending");
    const ok = await signInWithEmail(email.trim());
    setEmailState(ok ? "sent" : "error");
  };

  const openCrate = (which: "favorites" | "playlist") => {
    setOpen(false);
    // The crate panel lives on the home page: from anywhere else, go there and
    // it opens on arrival (lib/events keeps the request).
    afterClose(() => atHome(() => request("pulsar-open-crate", which)));
  };

  if (!sheet) return null;
  const { SidePanel } = sheet;
  return (
    <SidePanel open={open} onClose={() => setOpen(false)} label="Menu" side="left" width="min(92vw, 400px)" top="0px" modal>
      <div className="panel-head">
        <PanelLink href="/" onLeave={() => setOpen(false)} className="wordmark flex-1" aria-label="Pulsar home">
          Pulsar
        </PanelLink>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <nav aria-label="Collection" className="grid grid-cols-2 gap-2 px-5 py-5">
          <button type="button" onClick={() => openCrate("playlist")} className="deck-key is-card press-key flex h-[76px] items-center gap-3 px-4 text-left">
            <CrateIcon size={24} filled className="flex-shrink-0 text-peach" />
            <span>
              <span className="block text-[16px] font-semibold leading-tight">Crate</span>
              <span className="block text-[14px] text-ink/75">{counts.crate} saved</span>
            </span>
          </button>
          <button type="button" onClick={() => openCrate("favorites")} className="deck-key is-card press-key flex h-[76px] items-center gap-3 px-4 text-left">
            <Heart size={22} className="flex-shrink-0 fill-rose text-rose" aria-hidden />
            <span>
              <span className="block text-[16px] font-semibold leading-tight">Favorites</span>
              <span className="block text-[14px] text-ink/75">{counts.fav} loved</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              afterClose(() => request("pulsar-open-quests"));
            }}
            className="deck-key is-card press-key col-span-2 flex h-[76px] items-center gap-3 px-4 text-left"
          >
            <ListChecks size={23} className="flex-shrink-0 text-aqua" aria-hidden />
            <span className="min-w-0">
              <span className="block text-[16px] font-semibold leading-tight">Quests</span>
              <span className="block truncate text-[14px] text-ink/75">
                {quest ? `${quest.title}, ${doneCount(quest, quests.progress[quest.id])} of ${quest.steps.length}` : "Listening missions, one a day"}
              </span>
            </span>
          </button>
          <PanelLink href="/listen" onLeave={() => setOpen(false)} className="deck-key is-card press-key col-span-2 flex h-[76px] items-center gap-3 px-4 text-left">
            <Orbit size={23} strokeWidth={1.8} className="flex-shrink-0 text-peach" aria-hidden />
            <span>
              <span className="block text-[16px] font-semibold leading-tight">Listening room</span>
              <span className="block text-[14px] text-ink/75">Look inside the song that&rsquo;s on</span>
            </span>
          </PanelLink>
          <PanelLink href="/experience" prefetch={false} onLeave={() => setOpen(false)} className="deck-key is-card press-key col-span-2 flex h-[76px] items-center gap-3 px-4 text-left">
            <Box size={23} strokeWidth={1.8} className="flex-shrink-0 text-lilac" aria-hidden />
            <span>
              <span className="block text-[16px] font-semibold leading-tight">Your crate in 3D</span>
              <span className="block text-[14px] text-ink/75">Dig through it, or switch the gravity off</span>
            </span>
          </PanelLink>
          <PanelLink href="/samples" onLeave={() => setOpen(false)} className="deck-key is-card press-key col-span-2 flex h-[76px] items-center gap-3 px-4 text-left">
            <AudioLines size={23} strokeWidth={1.8} className="flex-shrink-0 text-butter" aria-hidden />
            <span>
              <span className="block text-[16px] font-semibold leading-tight">Samples</span>
              <span className="block text-[14px] text-ink/75">Songs built from other records</span>
            </span>
          </PanelLink>
          <PanelLink href="/mixtapes" onLeave={() => setOpen(false)} className="deck-key is-card press-key relative col-span-2 flex h-[76px] items-center gap-3 overflow-hidden px-4 text-left">
            <CassetteTape size={23} strokeWidth={1.8} className="flex-shrink-0 text-lilac" aria-hidden />
            <span>
              <span className="block text-[16px] font-semibold leading-tight">Mixtapes</span>
              <span className="block text-[14px] text-ink/75">Twelve, made by Pulsar</span>
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/tapes/kitchen-light.avif" alt="" width={760} height={540} loading="lazy" className="absolute -right-3 top-1/2 w-[132px] -translate-y-[42%] rotate-6" />
          </PanelLink>
        </nav>

        {/* Each swatch is the sky itself, painted by the same rule that paints the
            page (data-sky, app/styles/sky.css), with a record coming up. */}
        <Section label="Sky">
          <div className="grid grid-cols-2 gap-2.5">
            {THEMES.map((t) => {
              const on = themeId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setThemeId(t.id);
                    saveTheme(t.id);
                  }}
                  data-sky={t.id}
                  className="sky-swatch press-key h-[92px] px-4 pt-3 text-left last:odd:col-span-2"
                >
                  <span className="block h-full text-[15px] font-medium leading-tight">{t.name}</span>
                  {on && (
                    <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-cream text-deck" aria-hidden>
                      <Check size={15} strokeWidth={3} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </Section>

        <Section label="Show music as">
          <Segmented
            label="Show music as"
            options={FORMAT_OPTIONS}
            value={format}
            onChange={(f) => {
              setFormat(f);
              saveFormat(f);
              window.dispatchEvent(new CustomEvent("pulsar-format-change", { detail: f }));
            }}
          />
        </Section>

        <Section label="Releases">
          <Segmented<ShowType>
            label="Releases"
            options={SHOW_TYPES}
            value={showType}
            onChange={saveShowType}
          />
        </Section>

        <Section label="Selector starts with">
          <Segmented<AiMode>
            label="Selector starts with"
            options={AI}
            value={aiMode}
            onChange={(m) => {
              setAiMode(m);
              saveAiMode(m);
            }}
          />
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              afterClose(() => atHome(() => request("pulsar-retake-quiz", undefined)));
            }}
            className="deck-key press-key mt-3 h-11 px-4 text-[14px] font-medium"
          >
            Retake the picture quiz
          </button>
        </Section>

        <Section label="Sound">
          {/* Opt-in: a music app that clicks at you uninvited is worse than
              silent. Turning it on plays the key click itself (lib/sfx.ts), so
              the confirmation is the sound working. Keep onClick synchronous:
              lib/sfx opens its AudioContext inside this click, the only place
              WebKit will start one. */}
          <button
            type="button"
            role="switch"
            aria-checked={sounds}
            onClick={() => setSounds(!sounds)}
            className="press-surface flex min-h-14 w-full items-center justify-between gap-4 rounded-2xl text-left"
          >
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-ink">Interface sounds</span>
              <span className="block text-[14px] text-ink/75">Tape-deck sounds for keys, crates and exports</span>
            </span>
            <span
              aria-hidden="true"
              className={`flex h-7 w-12 flex-shrink-0 items-center rounded-full border px-[3px] transition-colors duration-fast ${
                sounds ? "border-aqua bg-aqua/30" : "border-white/30 bg-black/40"
              }`}
            >
              {/* The lit LED slides across. Plain CSS, and it snaps under
                  reduced motion. */}
              <span
                className={`h-5 w-5 rounded-full transition-transform duration-fast ease-out motion-reduce:transition-none ${
                  sounds ? "translate-x-5 bg-aqua" : "translate-x-0 bg-ink/70"
                }`}
              />
            </span>
          </button>
        </Section>

        {/* cross-device collection (only when Supabase auth is on) */}
        {syncConfigured() && (
          <Section label="Sync">
                {syncUser ? (
                  <div>
                    <p className="flex items-center gap-2 text-[15px] font-medium text-ink">
                      {synced.state === "done" ? <Check size={14} className="text-lilac" /> : <CloudUpload size={14} className="text-peach" />}
                      {synced.state === "done" ? "Synced across devices" : synced.state === "failed" ? "Not synced yet" : "Syncing…"}
                    </p>
                    <p className="mt-1 text-[14px] leading-relaxed text-ink/75">
                      {synced.state === "failed"
                        ? "Your account didn’t answer. Everything is safe in this browser, and it’ll try again by itself."
                        : synced.refused
                          ? `All but ${synced.refused}, which your account couldn’t take. ${synced.refused === 1 ? "It’s" : "They’re"} still in this browser.`
                          : "Your crates and favorites are in your account. Signing out takes them off this browser."}
                    </p>
                    <button
                      onClick={() => signOut()}
                      className="mt-2.5 deck-key press-key flex h-11 items-center px-4 text-[14px] font-medium"
                    >
                      Sign out
                    </button>
                  </div>
                ) : (
                  <div>
                    <p className="flex items-center gap-2 text-[15px] font-medium text-ink">
                      <CloudUpload size={14} className="text-peach" />
                      Keep my collection
                    </p>
                    <p className="mt-1 text-[14px] leading-relaxed text-ink/75">
                      Enter your email — we&apos;ll send a magic link to sync crates &amp; favorites
                      across devices.
                    </p>
                    {emailState === "sent" ? (
                      <p className="mt-2.5 rounded-2xl border border-lilac/30 bg-lilac/10 px-3 py-2 text-[13px] text-lilac">
                        Check your email for the sign-in link.
                      </p>
                    ) : (
                      <div className="mt-2.5 flex gap-1.5">
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && sendLink()}
                          placeholder="you@email.com"
                          aria-label="Email for magic link"
                          className="min-h-11 min-w-0 flex-1 well rounded-full px-4 text-[16px] placeholder:text-ink/60"
                        />
                        <button
                          onClick={sendLink}
                          disabled={emailState === "sending"}
                          className="play-key press-key min-h-11 flex-shrink-0 px-4 text-[14px] font-medium disabled:opacity-50"
                        >
                          {emailState === "sending" ? "Sending…" : "Send link"}
                        </button>
                      </div>
                    )}
                    {emailState === "error" && (
                      <p className="mt-2 text-[13px] text-butter">Couldn&apos;t send — try again.</p>
                    )}
                  </div>
                )}
          </Section>
        )}
      </div>
    </SidePanel>
  );
}
