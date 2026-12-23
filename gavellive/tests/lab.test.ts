import { afterAll, beforeAll, expect, it } from "vitest";
import { closePool, withDb } from "@/lib/db";
import { countLostUpdates, runLab } from "@/lib/lab";
import { createUsers } from "./helpers";

beforeAll(async () => {
  await createUsers(20);
});
afterAll(closePool);

it("counts accepted bids that replaced the same price", () => {
  expect(countLostUpdates([null, "100.00", "110.00"])).toBe(0);
  expect(countLostUpdates([null, null, "100.00", "100.00", "100.00"])).toBe(3);
});

it("safe strategy holds every invariant under real contention", async () => {
  const r = await runLab({ strategy: "safe", bids: 150, concurrency: 30 });
  expect(r.checks.filter((c) => !c.pass)).toEqual([]);
  expect(r.errored).toBe(0);
  expect(r.retries).toBeGreaterThan(0); // otherwise this proved nothing
});

// The control: if the naive version passed too, the test above would be vacuous.
it("naive strategy loses updates under the same load", async () => {
  const r = await runLab({ strategy: "naive", bids: 150, concurrency: 30 });
  expect(r.lostUpdates).toBeGreaterThan(0);
  expect(r.allPass).toBe(false);
});

it("cleans up its throwaway lots", async () => {
  await runLab({ strategy: "safe", bids: 5, concurrency: 2 });
  const { rows } = await withDb((c) =>
    c.query(`SELECT COUNT(*)::int AS n FROM auctions WHERE is_lab`),
  );
  expect(rows[0].n).toBe(0);
});
