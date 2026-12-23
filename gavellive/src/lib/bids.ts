import type { ClientBase } from "pg";
import { beginSql, isConflict, withDb } from "./db";
import { fromCents, MAX_CENTS, toCents } from "./money";

/**
 * Placing a bid: the correctness core.
 *
 * Concurrent bids read the same auction snapshot. Every accepted bid also
 * UPDATEs that one auctions row, so two racing bids always have a write-write
 * conflict and the database aborts all but one with SQLSTATE 40001. The loser
 * retries from the top against the new price, and may now be too low.
 *
 * Snapshot isolation is enough here, without full serializability, *because*
 * the row we validate against is the row we write. If validation ever depends
 * on a row this transaction only reads, write skew becomes possible.
 */

export type RejectReason =
  | "auction_not_found"
  | "auction_not_live"
  | "auction_ended"
  | "bidder_not_found"
  | "invalid_amount"
  | "bid_too_low"
  | "contention";

export type PlaceBidResult =
  | {
      status: "accepted";
      newHighBid: string;
      /** The price this bid replaced; null for an opening bid. */
      previousHighBid: string | null;
      endsAt: string;
      extended: boolean;
      attempts: number;
    }
  | {
      status: "rejected";
      reason: RejectReason;
      minBid?: string;
      attempts: number;
    };

export interface BidParams {
  auctionId: string;
  bidderId: string;
  amount: number;
}

const MAX_ATTEMPTS = 25;

/** Exponential backoff with full jitter, so losers don't retry in lockstep. */
function backoff(attempt: number): Promise<void> {
  const ceiling = Math.min(10 * 2 ** (attempt - 1), 400);
  return new Promise((r) => setTimeout(r, Math.random() * ceiling));
}

type Outcome = PlaceBidResult extends infer R
  ? R extends unknown
    ? Omit<R, "attempts">
    : never
  : never;

/** Read, validate, write. Shared by the safe path and the naive control. */
async function bidOnce(
  client: ClientBase,
  { auctionId, bidderId, amount }: BidParams,
): Promise<Outcome> {
  const { rows } = await client.query(
    `SELECT starting_price, bid_increment, current_high_bid, status, ends_at,
            anti_snipe_window_secs, anti_snipe_extend_secs,
            EXISTS (SELECT 1 FROM users WHERE id = $2) AS bidder_exists
       FROM auctions WHERE id = $1`,
    [auctionId, bidderId],
  );
  const a = rows[0];
  if (!a) return { status: "rejected", reason: "auction_not_found" };
  if (!a.bidder_exists) return { status: "rejected", reason: "bidder_not_found" };
  if (a.status !== "live") return { status: "rejected", reason: "auction_not_live" };

  const now = Date.now();
  const endsAtMs = new Date(a.ends_at).getTime();
  if (now >= endsAtMs) return { status: "rejected", reason: "auction_ended" };

  const cents = toCents(amount);
  const minCents =
    a.current_high_bid == null
      ? toCents(a.starting_price)
      : toCents(a.current_high_bid) + toCents(a.bid_increment);
  if (cents < minCents) {
    return {
      status: "rejected",
      reason: "bid_too_low",
      minBid: fromCents(minCents),
    };
  }

  // Anti-snipe: a bid inside the closing window pushes the clock out. Never
  // pull it in, in case the extension is shorter than the window.
  const extendedMs = now + a.anti_snipe_extend_secs * 1000;
  const extended =
    endsAtMs - now < a.anti_snipe_window_secs * 1000 && extendedMs > endsAtMs;
  const endsAt = new Date(extended ? extendedMs : endsAtMs).toISOString();

  await client.query(
    `INSERT INTO bids (auction_id, bidder_id, amount) VALUES ($1, $2, $3)`,
    [auctionId, bidderId, fromCents(cents)],
  );
  await client.query(
    `UPDATE auctions
        SET current_high_bid = $1, current_high_bidder_id = $2, ends_at = $3
      WHERE id = $4`,
    [fromCents(cents), bidderId, endsAt, auctionId],
  );

  return {
    status: "accepted",
    newHighBid: fromCents(cents),
    previousHighBid: a.current_high_bid,
    endsAt,
    extended,
  };
}

function invalidAmount(amount: number): boolean {
  const cents = toCents(amount);
  return !Number.isFinite(cents) || cents <= 0 || cents > MAX_CENTS;
}

export async function placeBid(params: BidParams): Promise<PlaceBidResult> {
  if (invalidAmount(params.amount)) {
    return { status: "rejected", reason: "invalid_amount", attempts: 0 };
  }

  return withDb(async (client) => {
    for (let attempt = 1; ; attempt++) {
      try {
        await client.query(beginSql());
        const outcome = await bidOnce(client, params);
        await client.query(outcome.status === "accepted" ? "COMMIT" : "ROLLBACK");
        return { ...outcome, attempts: attempt };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        if (!isConflict(err)) throw err;
        if (attempt >= MAX_ATTEMPTS) {
          return { status: "rejected", reason: "contention", attempts: attempt };
        }
        await backoff(attempt);
      }
    }
  });
}

/**
 * DELIBERATELY BROKEN. The control group for the Concurrency Lab.
 *
 * Identical statements and validation, but with no transaction around them:
 * the check-then-write most apps ship first. Racing bids validate against the
 * same stale price and overwrite each other. Never call this on a real lot.
 */
export async function placeBidNaive(params: BidParams): Promise<PlaceBidResult> {
  if (invalidAmount(params.amount)) {
    return { status: "rejected", reason: "invalid_amount", attempts: 0 };
  }
  // A single UPDATE can still conflict with another on DSQL; a naive app would
  // surface that as an error, so it is left uncaught here.
  return withDb(async (client) => ({
    ...(await bidOnce(client, params)),
    attempts: 1,
  }));
}
