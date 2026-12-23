# GavelLive

[![CI](https://github.com/amoghsingh130/gavellive/actions/workflows/ci.yml/badge.svg)](https://github.com/amoghsingh130/gavellive/actions/workflows/ci.yml)

A live auction app that keeps one correct price and one winner while hundreds of
people bid at once, plus a lab where you can watch the obvious implementation
get it wrong.

**[Live app](https://gavellive.vercel.app)** ·
**[Concurrency Lab](https://gavellive.vercel.app/lab)** ·
**[Demo video](https://www.youtube.com/watch?v=IcCN94iFmVs)**

![The Concurrency Lab after a run: the check-then-write version silently overwrote bids and sold to the wrong bidder, while the transactional version held every invariant](diagrams/concurrency-lab.jpg)

## The problem

Placing a bid looks like four easy steps: read the price, check the bid beats it,
save the bid, update the price. When two people bid at the same moment, both read
the same old price, both pass the check, and the second write erases the first.
Nothing throws. The auction just sells to the wrong person.

The [Concurrency Lab](gavellive/src/lib/lab.ts) runs that experiment for real. It
fires the same burst of bids through two implementations that share their SQL and
validation, then checks what the database stored. The run pictured above,
with 300 bids, 30 at a time, on local PostgreSQL 16:

| | Check, then write | Transaction with retry |
|---|---|---|
| Bids accepted | 300 | 55 |
| Bids silently overwritten | **210** | **0** |
| Final price is the highest bid | No ($3,050, not $3,090) | Yes |
| Highest bidder wins | No | Yes |
| Conflicts detected and retried | 0 | 248 |

The exact counts change from run to run. The right-hand column's zero does not.

## How it works

```mermaid
sequenceDiagram
    participant A as Bidder A
    participant DB as Database
    participant B as Bidder B
    A->>DB: BEGIN, read price $100
    B->>DB: BEGIN, read price $100
    A->>DB: save bid $110, set price $110, COMMIT
    DB-->>A: accepted
    B->>DB: save bid $110, set price $110, COMMIT
    DB-->>B: 40001, someone else changed this row
    Note over B: back off with jitter
    B->>DB: BEGIN, read price $110
    DB-->>B: rejected, the minimum is now $120
```

Three decisions carry the design. All of them are in
[`bids.ts`](gavellive/src/lib/bids.ts).

- **Snapshot isolation is enough, for a specific reason.** The transaction
  validates against the same row it writes, so two racing bids always have a
  write-write conflict and the database aborts one. If a rule ever depended on a
  row the transaction only reads, such as a bidder's credit limit, write skew
  would become possible and this would need a stronger approach.
- **Conflicts are retried, rejections are not.** A `40001` error means "you lost
  the race, look again". A low bid is a final answer. Retries use exponential
  backoff with full jitter so the losers don't collide again in lockstep.
- **Overwritten bids can be counted exactly.** The price only rises, so every
  accepted bid must replace a different previous price. Two accepted bids that
  replaced the same price are proof of a lost update.

The app runs on Amazon Aurora DSQL or any PostgreSQL. Both report conflicts as
`40001`, but DSQL takes no locks and aborts at commit, while PostgreSQL makes the
second writer wait and aborts it at the update. The bid code is the same for both.

## Testing

`npm test` runs against a real PostgreSQL, with no mocks:

- 30 simultaneous identical bids produce exactly one winner.
- A burst of 150 bids holds every invariant **and** must hit real conflicts, so
  the test can't pass by accident.
- The naive version must **fail** under the same load. That control shows the
  test can detect the bug.
- Bids racing a closing auction, last-second clock extensions, and float rounding
  (`1.10 + 2.20`) are covered too.

`npm run loadtest` does the same end to end over HTTP. On Aurora DSQL in June 2026,
300 bids at concurrency 50 finished with every invariant intact after 414 retries.

## Run it locally

You need Node 22.9+ and a PostgreSQL database.

```bash
git clone https://github.com/amoghsingh130/gavellive.git
cd gavellive/gavellive
npm install
createdb gavellive
cp .env.example .env.local   # then set DATABASE_URL
npm run db:push
npm run seed
npm run dev                  # http://localhost:3000/lab
```

## Limits

- **No login.** Visitors pick a seeded bidder, and the API trusts that choice. A
  real deployment would take the bidder from the session.
- **Updates are polled** every 750 ms, not pushed. That's fine for a demo and
  wasteful for a large audience.
- **One hot row per lot.** Bids on a single lot are effectively serialized, so
  throughput per lot is capped by commit latency. Separate lots don't contend.
- **Single region.** Multi-region DSQL is a design idea here, not something I ran.

[`ARCHITECTURE.md`](ARCHITECTURE.md) covers the components, data model and
closing logic.

## Stack

TypeScript · Next.js · React · Tailwind CSS · Aurora DSQL / PostgreSQL · Vitest ·
GitHub Actions · Vercel

---

Built for the H0 Hackathon (Vercel + AWS Databases). Listings are sample data. All
images used in this project are royalty-free demo assets, including product images
sourced from Unsplash.
