import { NextResponse } from "next/server";
import { isUuid, notFound, serverError } from "@/lib/http";
import { placeBid } from "@/lib/bids";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/auctions/:id/bids  { bidderId, amount }
// The demo has no login, so the bidder is chosen by the client. With real auth
// this must come from the session, never the body.
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id: auctionId } = await ctx.params;
  if (!isUuid(auctionId)) return notFound();

  let body: { bidderId?: unknown; amount?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const { bidderId, amount } = body;
  if (!isUuid(bidderId) || typeof amount !== "number" || !Number.isFinite(amount)) {
    return NextResponse.json(
      { error: "bidderId and numeric amount are required" },
      { status: 400 },
    );
  }

  try {
    const result = await placeBid({ auctionId, bidderId, amount });
    const httpStatus =
      result.status === "accepted" ? 200 : result.reason === "contention" ? 503 : 409;
    return NextResponse.json(result, { status: httpStatus });
  } catch (err) {
    return serverError(err);
  }
}
