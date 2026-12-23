import { randomUUID } from "node:crypto";
import { withDb } from "@/lib/db";

export async function createUsers(n: number): Promise<string[]> {
  return withDb(async (c) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const { rows } = await c.query(
        `INSERT INTO users (external_id, email, display_name)
         VALUES ($1, 'test@example.com', $2) RETURNING id`,
        [randomUUID(), `Bidder ${i}`],
      );
      ids.push(rows[0].id);
    }
    return ids;
  });
}

export async function createLot(
  sellerId: string,
  o: {
    start?: string;
    step?: string;
    endsInMs?: number;
    relistSecs?: number;
    status?: string;
  } = {},
): Promise<string> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO auctions
         (seller_id, title, starting_price, bid_increment, ends_at, relist_secs, status)
       VALUES ($1, 'Test lot', $2, $3, $4, $5, $6) RETURNING id`,
      [
        sellerId,
        o.start ?? "100.00",
        o.step ?? "10.00",
        new Date(Date.now() + (o.endsInMs ?? 3_600_000)).toISOString(),
        o.relistSecs ?? null,
        o.status ?? "live",
      ],
    );
    return rows[0].id;
  });
}

export async function readLot(id: string) {
  return withDb(async (c) => {
    const lot = (await c.query(`SELECT * FROM auctions WHERE id = $1`, [id])).rows[0];
    const bids = (
      await c.query(
        `SELECT * FROM bids WHERE auction_id = $1 ORDER BY amount DESC`,
        [id],
      )
    ).rows;
    return { lot, bids };
  });
}
