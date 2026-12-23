import { NextResponse } from "next/server";
import { isUuid, notFound, serverError } from "@/lib/http";
import { getAuction } from "@/lib/auctions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/auctions/:id — auction detail + recent bids + winner state.
// Triggers lazy close-on-read finalization.
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  try {
    const detail = await getAuction(id);
    if (!detail) {
      return notFound();
    }
    return NextResponse.json(detail);
  } catch (err) {
    return serverError(err);
  }
}
