import Link from "next/link";
import { notFound } from "next/navigation";
import { getAuction } from "@/lib/auctions";
import { isUuid } from "@/lib/http";
import AuctionDetailClient from "@/components/AuctionDetailClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AuctionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const detail = isUuid(id) ? await getAuction(id) : null;
  if (!detail) notFound();

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-4 pt-6 sm:px-6">
        <Link
          href="/auctions"
          className="inline-flex items-center gap-1.5 text-sm text-text-faint transition-colors hover:text-text"
        >
          <span aria-hidden>←</span> Back to the floor
        </Link>
      </div>
      <AuctionDetailClient initial={detail} />
    </>
  );
}
