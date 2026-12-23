import { NextResponse } from "next/server";
import { isUuid, notFound, serverError } from "@/lib/http";
import { closeAuction } from "@/lib/auctions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/auctions/:id/close — force-finalize an auction now (demo/admin).
export async function POST(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  try {
    const detail = await closeAuction(id);
    if (!detail) {
      return notFound();
    }
    return NextResponse.json(detail);
  } catch (err) {
    return serverError(err);
  }
}
