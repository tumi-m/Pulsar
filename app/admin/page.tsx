"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { ServiceSetup } from "@/components/export/ServiceSetup";

interface RunResult {
  releases_found: number;
  releases_saved: number;
  errors: string[];
  run_at: string;
}

/** Start the discovery agent by hand (POST /api/agent). */
export default function AdminPage() {
  const [secret, setSecret] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (running) return;
    setResult(null);
    if (!secret.trim()) return setError("Enter the trigger secret first. It is AGENT_TRIGGER_SECRET in the project’s settings.");
    setError(null);
    setRunning(true);
    try {
      const res = await fetch("/api/agent", { method: "POST", headers: { Authorization: `Bearer ${secret}` } });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setResult(data);
      else setError(data.error ?? `The agent answered ${res.status}.`);
    } catch {
      setError("The agent couldn’t be reached. Try again.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="page-foot mx-auto flex min-h-[88svh] w-full max-w-md flex-col px-5 pb-[calc(var(--page-foot)_+_64px)] pt-28">
      <h1 className="font-wide text-[34px] font-light leading-tight tracking-[-0.012em] sm:text-[42px]">Discovery agent</h1>
      <p className="mt-3 text-[16px] leading-relaxed text-ink/80">It looks for new releases every day by itself. This sends it out now.</p>

      <form
        className="mt-8"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label htmlFor="secret" className="text-[15px] font-medium text-ink">
          Trigger secret
        </label>
        <input
          id="secret"
          type="password"
          autoComplete="off"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          className="mt-2 h-12 w-full rounded-full border border-white/15 bg-white/[0.07] px-5 text-[16px] text-ink outline-none transition-colors duration-fast focus:border-peach"
        />
        <button type="submit" aria-busy={running} className="play-key press-key mt-4 flex h-12 w-full items-center justify-center gap-2.5 rounded-full text-[16px] font-medium">
          {running && <Loader2 size={17} className="animate-spin motion-reduce:animate-none" aria-hidden />}
          {running ? "Looking for records…" : "Send it out"}
        </button>
      </form>

      <div role="status" className="mt-6 text-[15px] leading-relaxed">
        {result && (
          <>
            <p className="text-[20px] text-ink">
              {result.releases_saved} {result.releases_saved === 1 ? "record" : "records"} saved
              {result.releases_found ? ` of ${result.releases_found} found` : ""}
            </p>
            <p className="text-ink/75">Finished at {new Date(result.run_at).toLocaleTimeString()}</p>
            {result.errors?.map((e, i) => (
              <p key={i} className="mt-2 text-butter">
                {e}
              </p>
            ))}
          </>
        )}
        {error && <p className="text-rose">{error}</p>}
      </div>

      <ServiceSetup />

      <Link href="/" className="mt-6 self-start text-[15px] text-ink/85 underline decoration-ink/35 underline-offset-4 hover:text-ink">
        Back to the records
      </Link>
    </div>
  );
}
