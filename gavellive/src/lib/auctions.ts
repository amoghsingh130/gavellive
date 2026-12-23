import type { ClientBase } from "pg";
import { beginSql, isConflict, withDb } from "./db";
import { toCents } from "./money";
import type { Auction, Bid } from "./types";

/**
 * Auction reads and winner finalization.
 *
 * Closing is lazy: an auction flips live -> ended the first time it is read
 * after its clock runs out, via one conditional UPDATE. If a last-second bid
 * just extended ends_at, the guard fails and the auction stays live.
 */

export interface AuctionDetail {
  auction: Auction;
  bids: Bid[];
  sold: boolean;
  winnerId: string | null;
}

/** How long a finished demo lot shows its result before it is relisted. */
const RELIST_DELAY_MS = 3 * 60_000;

function reserveMet(a: Auction): boolean {
  return (
    a.reserve_price == null ||
    (a.current_high_bid != null &&
      toCents(a.current_high_bid) >= toCents(a.reserve_price))
  );
}

/** Run a step that may lose a race to another request doing the same thing. */
async function ignoringConflict(step: () => Promise<unknown>): Promise<void> {
  try {
    await step();
  } catch (err) {
    if (!isConflict(err)) throw err;
  }
}

async function closeExpired(c: ClientBase): Promise<void> {
  await ignoringConflict(() =>
    c.query(
      `UPDATE auctions SET status = 'ended'
        WHERE status = 'live' AND ends_at <= now()`,
    ),
  );
}

/**
 * Keep the public demo floor alive with no cron job: lots with relist_secs set
 * reopen a few minutes after they end. The `ends_at` guard means that when
 * several requests notice at once, exactly one of them does the relisting.
 */
async function relistFinished(c: ClientBase): Promise<void> {
  const { rows } = await c.query(
    `SELECT id, ends_at, relist_secs FROM auctions
      WHERE status = 'ended' AND relist_secs IS NOT NULL AND ends_at <= $1`,
    [new Date(Date.now() - RELIST_DELAY_MS).toISOString()],
  );
  for (const lot of rows) {
    await ignoringConflict(async () => {
      try {
        await c.query(beginSql());
        const { rowCount } = await c.query(
          `UPDATE auctions
              SET status = 'live', current_high_bid = NULL,
                  current_high_bidder_id = NULL, ends_at = $1
            WHERE id = $2 AND status = 'ended' AND ends_at <= $3`,
          [
            new Date(Date.now() + lot.relist_secs * 1000).toISOString(),
            lot.id,
            new Date(Date.now() - RELIST_DELAY_MS).toISOString(),
          ],
        );
        if (rowCount) {
          await c.query(`DELETE FROM bids WHERE auction_id = $1`, [lot.id]);
        }
        await c.query("COMMIT");
      } catch (err) {
        await c.query("ROLLBACK").catch(() => {});
        throw err;
      }
    });
  }
}

export async function listAuctions(): Promise<Auction[]> {
  return withDb(async (c) => {
    await closeExpired(c);
    await relistFinished(c);
    const { rows } = await c.query<Auction>(
      `SELECT * FROM auctions WHERE NOT is_lab ORDER BY status DESC, ends_at ASC`,
    );
    return rows;
  });
}

export async function getAuction(id: string): Promise<AuctionDetail | null> {
  return withDb(async (c) => {
    await closeExpired(c);
    await relistFinished(c);
    const { rows } = await c.query<Auction>(
      `SELECT * FROM auctions WHERE id = $1`,
      [id],
    );
    if (rows.length === 0) return null;
    const auction = rows[0];
    const { rows: bids } = await c.query<Bid>(
      `SELECT * FROM bids WHERE auction_id = $1
        ORDER BY amount DESC, created_at DESC LIMIT 50`,
      [id],
    );
    const sold =
      auction.status === "ended" &&
      auction.current_high_bidder_id != null &&
      reserveMet(auction);
    return {
      auction,
      bids,
      sold,
      winnerId: sold ? auction.current_high_bidder_id : null,
    };
  });
}

/** Close an auction immediately (the demo's "close now" control). */
export async function closeAuction(id: string): Promise<AuctionDetail | null> {
  // Contends with in-flight bids for the same row, so retry if one beats us.
  for (let attempt = 1; ; attempt++) {
    try {
      await withDb((c) =>
        c.query(
          `UPDATE auctions SET status = 'ended', ends_at = now()
            WHERE id = $1 AND status = 'live'`,
          [id],
        ),
      );
      return getAuction(id);
    } catch (err) {
      if (!isConflict(err) || attempt >= 5) throw err;
    }
  }
}
