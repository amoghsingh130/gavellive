import { NextResponse } from "next/server";
import { engineLabel, withDb } from "@/lib/db";

// pg needs the Node.js runtime (not Edge), and this must never be statically
// cached — it proves a live database connection at request time.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = await withDb((client) =>
      client.query("SELECT 1 AS ok, now() AS server_time"),
    );
    return NextResponse.json({ ok: true, engine: engineLabel(), db: result.rows[0] });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ ok: false, engine: engineLabel() }, { status: 500 });
  }
}
