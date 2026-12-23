// Shared connection helper for the CLI scripts. Mirrors src/lib/db.ts.
import pg from "pg";
import { DsqlSigner } from "@aws-sdk/dsql-signer";

export const isPostgres = Boolean(process.env.DATABASE_URL);

export async function connect() {
  let client;
  if (isPostgres) {
    client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  } else {
    const host = process.env.DSQL_ENDPOINT;
    if (!host) {
      console.error("Set DATABASE_URL or DSQL_ENDPOINT (see .env.example).");
      process.exit(1);
    }
    const region = process.env.AWS_REGION ?? "us-east-1";
    const user = process.env.DSQL_USER ?? "admin";
    const signer = new DsqlSigner({ hostname: host, region });
    client = new pg.Client({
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
  }
  await client.connect();
  return client;
}
