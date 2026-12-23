import { afterAll, beforeAll, expect, it } from "vitest";
import { getAuction, listAuctions } from "@/lib/auctions";
import { placeBid } from "@/lib/bids";
import { closePool, withDb } from "@/lib/db";
import { createLot, createUsers, readLot } from "./helpers";

let users: string[];
beforeAll(async () => {
  users = await createUsers(3);
});
afterAll(closePool);

const expire = (id: string, agoMs: number) =>
  withDb((c) =>
    c.query(`UPDATE auctions SET ends_at = $1 WHERE id = $2`, [
      new Date(Date.now() - agoMs).toISOString(),
      id,
    ]),
  );

it("closes an expired auction on read and names the winner", async () => {
  const id = await createLot(users[0]);
  await placeBid({ auctionId: id, bidderId: users[1], amount: 100 });
  await expire(id, 1000);
  expect(await getAuction(id)).toMatchObject({ sold: true, winnerId: users[1] });
});

it("relists a finished demo lot once, with a clean slate", async () => {
  const id = await createLot(users[0], { relistSecs: 600 });
  await placeBid({ auctionId: id, bidderId: users[1], amount: 100 });
  await expire(id, 10 * 60_000);
  await Promise.all(Array.from({ length: 8 }, () => listAuctions()));

  const { lot, bids } = await readLot(id);
  expect(lot).toMatchObject({ status: "live", current_high_bid: null });
  expect(bids).toEqual([]);
  expect(await placeBid({ auctionId: id, bidderId: users[2], amount: 100 }))
    .toMatchObject({ status: "accepted" });
});

it("leaves lots without relist_secs closed", async () => {
  const id = await createLot(users[0]);
  await expire(id, 10 * 60_000);
  await listAuctions();
  expect((await readLot(id)).lot.status).toBe("ended");
});
