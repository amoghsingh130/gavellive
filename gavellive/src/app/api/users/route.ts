import { NextResponse } from "next/server";
import { serverError } from "@/lib/http";
import { listUsers } from "@/lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/users — the bidder roster for the identity picker.
export async function GET() {
  try {
    const users = await listUsers();
    return NextResponse.json({ users });
  } catch (err) {
    return serverError(err);
  }
}
