import { Client, Pool, type ClientBase } from "pg";
import { DsqlSigner } from "@aws-sdk/dsql-signer";

/**
 * Database access. Two interchangeable drivers, one transaction contract:
 *
 *   DATABASE_URL set   -> any PostgreSQL (local, CI, or a hosted instance)
 *   DSQL_ENDPOINT set  -> Amazon Aurora DSQL with short-lived IAM tokens
 *
 * Both run bids under snapshot isolation (PostgreSQL REPEATABLE READ) and both
 * report a write-write conflict as SQLSTATE 40001, so lib/bids.ts does not know
 * which one it is talking to. They differ in *when* the conflict surfaces:
 * DSQL takes no locks and aborts the loser at COMMIT; Postgres makes the loser
 * wait on the row lock and aborts it at UPDATE.
 */

export type Driver = "postgres" | "dsql";

export function driver(): Driver {
  return process.env.DATABASE_URL ? "postgres" : "dsql";
}

export function engineLabel(): string {
  return driver() === "postgres" ? "PostgreSQL" : "Aurora DSQL";
}

/**
 * DSQL's isolation level is fixed at REPEATABLE READ. Postgres defaults to READ
 * COMMITTED, which would silently allow lost updates, so ask for it explicitly.
 */
export function beginSql(): string {
  return driver() === "postgres"
    ? "BEGIN ISOLATION LEVEL REPEATABLE READ"
    : "BEGIN";
}

/** True when the database aborted us because another transaction won the race. */
export function isConflict(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "40001" || code === "40P01";
}

// Postgres credentials don't expire, so connections are pooled per instance.
let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.PG_POOL_MAX ?? 50),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
    // Without a listener, an idle connection dropping would crash the process.
    pool.on("error", (err) => console.error("idle pg client error", err));
  }
  return pool;
}

/** Close pooled connections (tests and scripts; the server never calls this). */
export async function closePool(): Promise<void> {
  const p = pool;
  pool = null;
  await p?.end();
}

/** DSQL auth tokens expire, so each unit of work opens a fresh connection. */
async function connectDsql(): Promise<Client> {
  const host = process.env.DSQL_ENDPOINT;
  if (!host) throw new Error("Set DATABASE_URL or DSQL_ENDPOINT");
  const region = process.env.AWS_REGION ?? "us-east-1";
  const user = process.env.DSQL_USER ?? "admin";
  const signer = new DsqlSigner({ hostname: host, region });
  const client = new Client({
    host,
    port: 5432,
    user,
    database: process.env.DSQL_DATABASE ?? "postgres",
    password:
      user === "admin"
        ? await signer.getDbConnectAdminAuthToken()
        : await signer.getDbConnectAuthToken(),
    ssl: { rejectUnauthorized: true },
  });
  await client.connect();
  return client;
}

/** Run work on one connection, always releasing it afterwards. */
export async function withDb<T>(
  fn: (client: ClientBase) => Promise<T>,
): Promise<T> {
  if (driver() === "postgres") {
    const client = await getPool().connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }
  const client = await connectDsql();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
