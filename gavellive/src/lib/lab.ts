import { placeBid, placeBidNaive } from "./bids";
import { engineLabel, withDb } from "./db";
import { fromCents, toCents } from "./money";

/**
 * The Concurrency Lab: a controlled experiment, not a simulation.
 *
 * Each run creates a throwaway lot, fires N real concurrent bids at it through
 * one of two strategies, checks the invariants against what the database
 * actually stored, then deletes the lot. The strategies share their SQL and
 * validation; the only variable is the transaction-and-retry wrapper.
 */

export type Strategy = "naive" | "safe";

export interface LabCheck {
  label: string;
  pass: boolean;
  detail: string;
}

export interface LabProgress {
  strategy: Strategy;
  completed: number;
  total: number;
  accepted: number;
  rejected: number;
  errored: number;
  retries: number;
}

export interface LabResult extends LabProgress {
  engine: string;
  concurrency: number;
  maxAttempts: number;
  elapsedMs: number;
  p50: number;
  p99: number;
  lostUpdates: number;
  finalPrice: string | null;
  highestBid: string | null;
  checks: LabCheck[];
  allPass: boolean;
}

export const MAX_BIDS = 300;
export const MAX_CONCURRENCY = 40;

const PROGRESS_MS = 120;
const START_CENTS = 100_00;
const INCREMENT_CENTS = 10_00;

export function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((q / 100) * sorted.length) - 1;
  return Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, idx))]);
}

/**
 * Count updates that were silently overwritten.
 *
 * In any correct history the price strictly increases, so each accepted bid
 * replaces a *different* previous price. If two accepted bids both replaced the
 * same price, one of them validated against stale data and clobbered the other.
 */
export function countLostUpdates(replaced: (string | null)[]): number {
  return replaced.length - new Set(replaced).size;
}

async function createLabLot(): Promise<{ id: string; bidders: string[] }> {
  return withDb(async (c) => {
    const { rows: users } = await c.query<{ id: string }>(
      `SELECT id FROM users ORDER BY created_at ASC LIMIT 60`,
    );
    if (users.length === 0) throw new Error("no users seeded");
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO auctions
         (seller_id, title, starting_price, bid_increment, ends_at, is_lab)
       VALUES ($1, 'Concurrency Lab', $2, $3, $4, true) RETURNING id`,
      [
        users[0].id,
        fromCents(START_CENTS),
        fromCents(INCREMENT_CENTS),
        new Date(Date.now() + 3_600_000).toISOString(),
      ],
    );
    return { id: rows[0].id, bidders: users.map((u) => u.id) };
  });
}

async function deleteLabLot(id: string): Promise<void> {
  await withDb(async (c) => {
    await c.query(`DELETE FROM bids WHERE auction_id = $1`, [id]);
    await c.query(`DELETE FROM auctions WHERE id = $1 AND is_lab`, [id]);
  });
}

export async function runLab(
  opts: { strategy: Strategy; bids?: number; concurrency?: number },
  onProgress?: (p: LabProgress) => void,
): Promise<LabResult> {
  const total = Math.max(2, Math.min(opts.bids ?? 150, MAX_BIDS));
  const concurrency = Math.max(
    1,
    Math.min(opts.concurrency ?? 30, MAX_CONCURRENCY),
  );
  const place = opts.strategy === "safe" ? placeBid : placeBidNaive;

  const lot = await createLabLot();
  try {
    const state: LabProgress = {
      strategy: opts.strategy,
      completed: 0,
      total,
      accepted: 0,
      rejected: 0,
      errored: 0,
      retries: 0,
    };
    let maxAttempts = 0;
    let topAccepted = 0;
    const replaced: (string | null)[] = [];
    const latencies: number[] = [];

    const started = Date.now();
    const ticker = onProgress
      ? setInterval(() => onProgress({ ...state }), PROGRESS_MS)
      : null;

    let cursor = 0;
    const worker = async () => {
      while (cursor < total) {
        const i = cursor++;
        const amountCents = START_CENTS + i * INCREMENT_CENTS;
        const t0 = Date.now();
        try {
          const r = await place({
            auctionId: lot.id,
            bidderId: lot.bidders[i % lot.bidders.length],
            amount: amountCents / 100,
          });
          state.retries += Math.max(0, r.attempts - 1);
          maxAttempts = Math.max(maxAttempts, r.attempts);
          if (r.status === "accepted") {
            state.accepted++;
            replaced.push(r.previousHighBid);
            topAccepted = Math.max(topAccepted, amountCents);
          } else {
            state.rejected++;
          }
        } catch (err) {
          state.errored++;
          if (state.errored === 1) console.error("lab bid failed", err);
        }
        state.completed++;
        latencies.push(Date.now() - t0);
      }
    };
    try {
      await Promise.all(Array.from({ length: concurrency }, worker));
    } finally {
      if (ticker) clearInterval(ticker);
    }
    const elapsedMs = Date.now() - started;
    onProgress?.({ ...state });

    // Verify against stored state, not against what the workers believe.
    const stored = await withDb(async (c) => {
      const { rows: a } = await c.query(
        `SELECT current_high_bid, current_high_bidder_id FROM auctions WHERE id = $1`,
        [lot.id],
      );
      const { rows: n } = await c.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM bids WHERE auction_id = $1`,
        [lot.id],
      );
      const { rows: top } = await c.query(
        `SELECT amount, bidder_id FROM bids
          WHERE auction_id = $1 ORDER BY amount DESC LIMIT 1`,
        [lot.id],
      );
      return {
        price: a[0].current_high_bid as string | null,
        winner: a[0].current_high_bidder_id as string | null,
        rows: n[0].n,
        topAmount: (top[0]?.amount ?? null) as string | null,
        topBidder: (top[0]?.bidder_id ?? null) as string | null,
      };
    });

    const lostUpdates = countLostUpdates(replaced);
    const checks: LabCheck[] = [
      {
        label: "Every accepted bid is stored exactly once",
        pass: stored.rows === state.accepted,
        detail: `${stored.rows} rows stored, ${state.accepted} accepted`,
      },
      {
        label: "No bid overwrote another",
        pass: lostUpdates === 0,
        detail: `${lostUpdates} of ${state.accepted} accepted bids used a stale price`,
      },
      {
        label: "Final price is the highest accepted bid",
        pass:
          stored.price != null &&
          stored.topAmount != null &&
          toCents(stored.price) === toCents(stored.topAmount) &&
          toCents(stored.price) === topAccepted,
        detail: `price $${stored.price}, highest bid $${stored.topAmount}`,
      },
      {
        label: "The highest bidder wins",
        pass: stored.winner != null && stored.winner === stored.topBidder,
        detail:
          stored.winner === stored.topBidder
            ? "the winner placed the highest bid"
            : "the lot went to someone who was outbid",
      },
    ];

    const sorted = latencies.sort((a, b) => a - b);
    return {
      ...state,
      engine: engineLabel(),
      concurrency,
      maxAttempts,
      elapsedMs,
      p50: percentile(sorted, 50),
      p99: percentile(sorted, 99),
      lostUpdates,
      finalPrice: stored.price,
      highestBid: stored.topAmount,
      checks,
      allPass: checks.every((c) => c.pass),
    };
  } finally {
    await deleteLabLot(lot.id).catch((err) =>
      console.error("lab cleanup failed", err),
    );
  }
}
