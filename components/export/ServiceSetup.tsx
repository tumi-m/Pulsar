"use client";

import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { ensureDspConfig, providerConfigured, providerMissing, providersKnown } from "@/lib/dsp";
import { request } from "@/lib/events";
import { PLATFORMS } from "../platforms";

/** What each service needs before Pulsar can create playlists on it. */
const SETUP: Record<string, { console: string; consoleLabel: string; steps: string[] }> = {
  spotify: {
    console: "https://developer.spotify.com/dashboard",
    consoleLabel: "Spotify dashboard",
    steps: [
      "Create an app and set SPOTIFY_CLIENT_ID to its Client ID.",
      "Add the redirect address above, exactly. Tick “Web API” under APIs used.",
      "Development mode allows up to 5 accounts (Users & Access), and the owner needs Premium.",
    ],
  },
  youtube_music: {
    console: "https://console.cloud.google.com/apis/credentials",
    consoleLabel: "Google Cloud credentials",
    steps: [
      "Enable YouTube Data API v3. Create an OAuth client of type “Web application”.",
      "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, and add the redirect address above.",
      "Until Google verifies the app, add each account as a test user. The default quota covers roughly 65 tracks a day.",
    ],
  },
  tidal: {
    console: "https://developer.tidal.com/dashboard",
    consoleLabel: "TIDAL developer portal",
    steps: [
      "Request Open API access and set TIDAL_CLIENT_ID.",
      "Add the redirect address above. Enable playlists.read, playlists.write, collection.read, user.read and search.read.",
    ],
  },
  apple_music: {
    console: "https://developer.apple.com/account/resources/authkeys/list",
    consoleLabel: "Apple Developer keys",
    steps: [
      "Create a MusicKit key (paid Apple Developer membership).",
      "Set APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY and APPLE_MUSIC_ENABLED=true.",
      "Listeners need an Apple Music subscription and must allow the sign-in pop-up.",
    ],
  },
};

/** For whoever runs the site, on /admin: which services playlists can be made on, and what the others are waiting for. */
export function ServiceSetup() {
  const [origin, setOrigin] = useState<string | null>(null);
  const [known, setKnown] = useState(true);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true;
    const show = () => {
      if (!on) return;
      setKnown(providersKnown());
      setOrigin(`${window.location.origin}/`);
    };
    ensureDspConfig(true).then(show, show);
    return () => {
      on = false;
    };
  }, [tries]);

  return (
    <section aria-labelledby="services" className="mt-16 border-t border-white/10 pt-10">
      <h2 id="services" className="font-wide text-[26px] font-light leading-tight tracking-[-0.02em]">
        Music services
      </h2>
      <p className="mt-2 text-[16px] leading-relaxed text-ink/80">A service shows up in Export and in Services once its settings are in Vercel and the site has been deployed again.</p>
      {origin && (
        <>
          <p className="mt-6 text-[15px] font-medium">Redirect address to register, with its last slash</p>
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(origin)
                .then(() => request("pulsar-toast", "Address copied"))
                .catch(() => {})
            }
            className="deck-key press-key mt-2 flex h-12 w-full items-center gap-3 px-5 text-left"
          >
            <span className="min-w-0 flex-1 truncate font-mono text-[14px]">{origin}</span>
            <Copy size={16} className="flex-shrink-0" aria-hidden />
            <span className="sr-only">Copy</span>
          </button>
          {!known && (
            <div role="alert" className="mt-6 flex items-center gap-3 text-[15px] leading-snug text-ink/85">
              <p className="min-w-0 flex-1">The settings couldn’t be looked up just now, so there is no saying which are ready.</p>
              <button type="button" onClick={() => setTries((n) => n + 1)} className="deck-key press-key h-11 flex-shrink-0 px-4 text-[14px] font-medium">
                Try again
              </button>
            </div>
          )}
          <ul className="ruled mt-6">
            {PLATFORMS.filter((p) => SETUP[p.key]).map((p) => {
              const ready = providerConfigured(p.key);
              const missing = providerMissing(p.key);
              const setup = SETUP[p.key];
              return (
                <li key={p.key} className="py-5">
                  <h3 className="flex flex-wrap items-baseline justify-between gap-x-4 text-[17px] font-medium">
                    {p.label}
                    <span className={`text-[14px] font-normal ${ready ? "text-aqua" : "text-ink/75"}`}>{ready ? "Ready" : known ? "Not set up" : "Not known"}</span>
                  </h3>
                  {!ready && (
                    <>
                      {missing.length > 0 && <p className="mt-1 font-mono text-[13px] text-butter [overflow-wrap:anywhere]">Missing {missing.join(", ")}</p>}
                      <ol className="mt-2 grid auto-rows-max grid-cols-1 gap-1 list-decimal pl-5 text-[15px] leading-relaxed text-ink/80">
                        {setup.steps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ol>
                    </>
                  )}
                  <a href={setup.console} target="_blank" rel="noopener noreferrer" className="panel-link mt-2 inline-flex min-h-11 items-center text-[15px]">
                    {setup.consoleLabel}
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
