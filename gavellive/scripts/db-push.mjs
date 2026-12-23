// Applies db/schema.sql one statement at a time, reporting each result.
// Run with: npm run db:push

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { connect, isPostgres } from "./_db.mjs";

const client = await connect();

const here = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(join(here, "..", "db", "schema.sql"), "utf8");

// Strip line comments, then split into individual statements on ';'.
// (schema.sql has no functions/dollar-quoted bodies, so a simple split is safe.)
const statements = sql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean)
  // ASYNC index builds are DSQL-only syntax.
  .map((s) => (isPostgres ? s.replace("CREATE INDEX ASYNC", "CREATE INDEX") : s));

let ok = 0;
let fail = 0;
for (const stmt of statements) {
  const label = stmt.replace(/\s+/g, " ").slice(0, 72);
  try {
    await client.query(stmt);
    console.log(`✅ ${label}`);
    ok++;
  } catch (err) {
    console.log(`❌ ${label}`);
    console.log(`     ${err.message}`);
    fail++;
  }
}

await client.end();
console.log(`\nDone: ${ok} succeeded, ${fail} failed.`);
process.exit(fail > 0 ? 1 : 0);
