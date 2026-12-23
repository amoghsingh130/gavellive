import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeAuction } from "@/lib/auctions";
import { placeBid } from "@/lib/bids";
import { closePool } from "@/lib/db";
import { createLot, createUsers, readLot } from "./helpers";

let users: string[];
beforeAll(async () => {
  users = await createUsers(10);
});
afterAll(closePool);

describe("placeBid under concurrency", () => {
  it("accepts exactly one of 30 identical simultaneous bids", async () => {
    const auctionId = await createLot(users[0]);
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        placeBid({ auctionId, bidderId: users[i % 10], amount: 100 }),
      ),
    );
    expect(results.filter((r) => r.status === "accepted")).toHaveLength(1);
    const { lot, bids } = await readLot(auctionId);
    expect(bids).toHaveLength(1);
    expect(lot.current_high_bidder_id).toBe(bids[0].bidder_id);
  });

  it("never sells to someone who bid after the close", async () => {
    const auctionId = await createLot(users[0]);
    const bids = Array.from({ length: 20 }, (_, i) =>
      placeBid({ auctionId, bidderId: users[i % 10], amount: 100 + i * 10 }),
    );
    await closeAuction(auctionId);
    await Promise.all(bids);

    const { lot, bids: stored } = await readLot(auctionId);
    expect(lot.status).toBe("ended");
    expect(lot.current_high_bid).toBe(stored[0]?.amount ?? null);
    const late = await placeBid({ auctionId, bidderId: users[1], amount: 9999 });
    expect(late).toMatchObject({ status: "rejected", reason: "auction_not_live" });
  });
});

describe("placeBid rules", () => {
  it("compares prices in cents, not floats", async () => {
    // 1.10 + 2.20 is 3.3000000000000003 in floating point.
    const auctionId = await createLot(users[0], { start: "1.10", step: "2.20" });
    await placeBid({ auctionId, bidderId: users[0], amount: 1.1 });
    const r = await placeBid({ auctionId, bidderId: users[1], amount: 3.3 });
    expect(r).toMatchObject({ status: "accepted", previousHighBid: "1.10" });
  });

  it("reports the minimum when a bid is too low", async () => {
    const auctionId = await createLot(users[0]);
    await placeBid({ auctionId, bidderId: users[0], amount: 100 });
    const r = await placeBid({ auctionId, bidderId: users[1], amount: 105 });
    expect(r).toMatchObject({ reason: "bid_too_low", minBid: "110.00" });
  });

  it("rejects bidders and auctions that don't exist", async () => {
    const auctionId = await createLot(users[0]);
    expect(
      await placeBid({ auctionId, bidderId: randomUUID(), amount: 100 }),
    ).toMatchObject({ reason: "bidder_not_found" });
    expect(
      await placeBid({ auctionId: randomUUID(), bidderId: users[0], amount: 100 }),
    ).toMatchObject({ reason: "auction_not_found" });
  });

  it.each([0, -5, NaN, Infinity, 1e12])("rejects the amount %s", async (amount) => {
    const r = await placeBid({ auctionId: randomUUID(), bidderId: users[0], amount });
    expect(r).toMatchObject({ reason: "invalid_amount" });
  });

  it("rejects bids once the clock has run out", async () => {
    const auctionId = await createLot(users[0], { endsInMs: -1000 });
    const r = await placeBid({ auctionId, bidderId: users[0], amount: 100 });
    expect(r).toMatchObject({ reason: "auction_ended" });
  });

  it("extends the clock only inside the anti-snipe window", async () => {
    const closing = await createLot(users[0], { endsInMs: 5_000 });
    const early = await createLot(users[0], { endsInMs: 600_000 });
    const before = Date.now();
    const a = await placeBid({ auctionId: closing, bidderId: users[0], amount: 100 });
    const b = await placeBid({ auctionId: early, bidderId: users[0], amount: 100 });
    expect(a).toMatchObject({ status: "accepted", extended: true });
    expect(b).toMatchObject({ status: "accepted", extended: false });
    const { lot } = await readLot(closing);
    expect(lot.ends_at.getTime()).toBeGreaterThanOrEqual(before + 30_000);
  });
});
