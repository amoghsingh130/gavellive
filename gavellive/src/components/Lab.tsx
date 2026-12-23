"use client";

import { useState } from "react";
import type { LabProgress, LabResult, Strategy } from "@/lib/lab";
import { formatMoney } from "@/lib/format";

const BID_COUNTS = [50, 150, 300];
const CONCURRENCY = 30;

type Side = { progress: LabProgress | null; result: LabResult | null };
type Sides = Record<Strategy, Side>;

const EMPTY: Sides = {
  naive: { progress: null, result: null },
  safe: { progress: null, result: null },
};

const COPY: Record<Strategy, { title: string; blurb: string; code: string }> = {
  naive: {
    title: "Check, then write",
    blurb: "The version most apps ship first. It passes every single-user test.",
    code: `SELECT price …
if (bid < price + step) reject
INSERT bid …
UPDATE price …`,
  },
  safe: {
    title: "Transaction with retry",
    blurb: "What GavelLive runs. The same SQL, wrapped in snapshot isolation.",
    code: `BEGIN  -- repeatable read
  …same four steps…
COMMIT
on 40001: back off, re-read, retry`,
  },
};

const ERRORS: Record<string, string> = {
  lab_busy: "Someone else is running the experiment. Try again in a few seconds.",
};

/** Run one strategy, reporting each NDJSON message as it arrives. */
async function runStrategy(
  strategy: Strategy,
  bids: number,
  onUpdate: (side: Partial<Side>) => void,
): Promise<void> {
  const res = await fetch("/api/lab", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ strategy, bids, concurrency: CONCURRENCY }),
  });
  if (!res.ok || !res.body) {
    const { error } = await res.json().catch(() => ({ error: "" }));
    throw new Error(ERRORS[error] ?? "The experiment couldn’t start. Try again.");
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const msg = JSON.parse(line);
      if (msg.type === "progress") onUpdate({ progress: msg });
      if (msg.type === "result") {
        finished = true;
        onUpdate({ result: msg });
      }
    }
  }
  if (!finished) throw new Error("The run stopped early. Try again.");
}

export default function Lab() {
  const [bids, setBids] = useState(150);
  const [sides, setSides] = useState<Sides>(EMPTY);
  const [running, setRunning] = useState<Strategy | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setSides(EMPTY);
    setError(null);
    try {
      // One after the other, so neither run slows the other down.
      for (const strategy of ["naive", "safe"] as const) {
        setRunning(strategy);
        await runStrategy(strategy, bids, (update) =>
          setSides((s) => ({ ...s, [strategy]: { ...s[strategy], ...update } })),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The run failed. Try again.");
    } finally {
      setRunning(null);
    }
  }

  return (
    <>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <div className="flex gap-2" role="group" aria-label="Number of bids">
          {BID_COUNTS.map((n) => (
            <button
              key={n}
              onClick={() => setBids(n)}
              disabled={running != null}
              aria-pressed={bids === n}
              className={`nums rounded-lg border px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 ${
                bids === n
                  ? "border-accent/50 bg-accent-soft text-accent"
                  : "border-border bg-surface text-text-muted hover:border-accent/30"
              }`}
            >
              {n} bids
            </button>
          ))}
        </div>
        <button
          onClick={run}
          disabled={running != null}
          className="rounded-xl bg-accent px-6 py-3 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {running ? "Running…" : "Run the experiment"}
        </button>
        <span className="text-sm text-text-muted">
          {CONCURRENCY} bidders at a time, on a throwaway lot
        </span>
      </div>
      {error && (
        <p role="alert" className="mt-4 text-sm font-medium text-rose">
          {error}
        </p>
      )}

      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        {(["naive", "safe"] as const).map((s) => (
          <StrategyCard
            key={s}
            strategy={s}
            side={sides[s]}
            active={running === s}
          />
        ))}
      </div>
    </>
  );
}

function StrategyCard({
  strategy,
  side: { progress, result },
  active,
}: {
  strategy: Strategy;
  side: Side;
  active: boolean;
}) {
  const copy = COPY[strategy];
  const now = result ?? progress;
  return (
    <section className="flex flex-col rounded-3xl border border-border bg-surface p-6 shadow-card">
      <h2 className="text-xl font-extrabold tracking-tight text-text">{copy.title}</h2>
      <p className="mt-1 text-sm text-text-muted">{copy.blurb}</p>
      <pre className="nums mt-4 overflow-x-auto rounded-xl bg-surface-2 p-4 text-xs leading-relaxed text-text">
        {copy.code}
      </pre>

      <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div
          className="h-full rounded-full bg-accent transition-all duration-150"
          style={{ width: `${now ? (now.completed / now.total) * 100 : 0}%` }}
        />
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-3">
        <Stat label="Accepted" value={now?.accepted} />
        <Stat label="Rejected" value={now?.rejected} />
        <Stat label="Conflicts retried" value={now?.retries} />
      </dl>

      {result ? (
        <div className="mt-5" aria-live="polite">
          <p
            className={`rounded-2xl px-4 py-3 text-base font-bold ${
              result.allPass ? "bg-emerald-soft text-text" : "bg-rose-soft text-text"
            }`}
          >
            {result.lostUpdates > 0
              ? `${result.lostUpdates} bids silently overwritten`
              : result.allPass
                ? "Every invariant held"
                : "An invariant failed"}
          </p>
          <ul className="mt-4 space-y-3">
            {result.checks.map((c) => (
              <li key={c.label} className="flex gap-3">
                <span
                  aria-label={c.pass ? "Passed" : "Failed"}
                  className={`font-bold ${c.pass ? "text-emerald" : "text-rose"}`}
                >
                  {c.pass ? "✓" : "✕"}
                </span>
                <div>
                  <p className="text-sm font-semibold text-text">{c.label}</p>
                  <p className="text-xs text-text-muted">{c.detail}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="nums mt-5 border-t border-border-soft pt-4 text-xs text-text-muted">
            {result.engine} · sold at {formatMoney(result.finalPrice)} · p50 {result.p50} ms ·
            p99 {result.p99} ms · {result.elapsedMs} ms total
            {result.errored > 0 && ` · ${result.errored} errors`}
          </p>
        </div>
      ) : (
        <p className="mt-5 text-sm text-text-muted">
          {active ? "Bidding…" : "Results appear here after a run."}
        </p>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div>
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="nums text-2xl font-bold text-text">{value ?? "–"}</dd>
    </div>
  );
}
