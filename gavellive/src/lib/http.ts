import { NextResponse } from "next/server";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** Log the detail server-side; don't send hostnames or SQL to the browser. */
export function serverError(err: unknown) {
  console.error(err);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export function notFound() {
  return NextResponse.json({ error: "auction_not_found" }, { status: 404 });
}
