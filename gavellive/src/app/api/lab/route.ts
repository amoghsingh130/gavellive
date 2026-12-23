import { NextResponse } from "next/server";
import { runLab, type Strategy } from "@/lib/lab";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// One experiment at a time per server instance: a public button that fires
// hundreds of transactions shouldn't be stackable. (Best effort: instances
// don't share this flag.)
let running = false;

// POST /api/lab  { strategy: "naive" | "safe", bids?, concurrency? }
// Streams newline-delimited JSON: progress snapshots, then a result or error.
export async function POST(req: Request) {
  let body: { strategy?: unknown; bids?: unknown; concurrency?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (body.strategy !== "naive" && body.strategy !== "safe") {
    return NextResponse.json({ error: "invalid_strategy" }, { status: 400 });
  }
  if (running) {
    return NextResponse.json({ error: "lab_busy" }, { status: 429 });
  }
  running = true;

  const strategy: Strategy = body.strategy;
  const encoder = new TextEncoder();
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (msg: object) => {
        if (open) controller.enqueue(encoder.encode(JSON.stringify(msg) + "\n"));
      };
      try {
        const result = await runLab(
          { strategy, bids: int(body.bids), concurrency: int(body.concurrency) },
          (p) => send({ type: "progress", ...p }),
        );
        send({ type: "result", ...result });
      } catch (err) {
        console.error(err);
        send({ type: "error" });
      } finally {
        running = false;
        if (open) controller.close();
      }
    },
    cancel() {
      open = false; // visitor left; let the run finish and clean up
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, no-transform",
    },
  });
}

function int(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : undefined;
}
