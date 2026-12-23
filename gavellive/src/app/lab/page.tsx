import type { Metadata } from "next";
import Lab from "@/components/Lab";

export const metadata: Metadata = {
  title: "Concurrency Lab · GavelLive",
  description:
    "Fire the same burst of concurrent bids through a naive implementation and a correct one, and compare what the database stored.",
};

export default function LabPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
      <h1 className="text-4xl font-extrabold tracking-tight text-text sm:text-5xl">
        Concurrency Lab
      </h1>
      <p className="mt-3 max-w-2xl text-base leading-relaxed text-text-muted">
        When many people bid at once, a simple auction can sell to the wrong
        person without raising an error. Run the same burst of bids through two
        implementations and compare what the database stored.
      </p>
      <Lab />
      <section className="mt-10 max-w-2xl">
        <h2 className="text-lg font-bold text-text">How overwritten bids are counted</h2>
        <p className="mt-2 text-sm leading-relaxed text-text-muted">
          The price only goes up, so in a correct auction every accepted bid
          replaces a different previous price. If two accepted bids replaced the
          same price, one of them was checked against stale data and wiped out the
          other. The lab counts those collisions.
        </p>
      </section>
    </main>
  );
}
