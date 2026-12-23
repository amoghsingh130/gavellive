import { execFileSync } from "node:child_process";

/**
 * Database tests need a real PostgreSQL. They use TEST_DATABASE_URL, never
 * DATABASE_URL, so running them can't touch your development data.
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      "Set TEST_DATABASE_URL, e.g. postgres://postgres:postgres@localhost:5432/gavellive_test",
    );
  }
  process.env.DATABASE_URL = url;
  process.env.PG_POOL_MAX = "30";
  execFileSync("node", ["scripts/db-push.mjs"], { env: process.env });
}
