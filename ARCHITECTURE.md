# Architecture

GavelLive is one Next.js app on Vercel talking directly to one database. There is
no cache, queue or background worker: the database is the only source of truth.

```mermaid
flowchart LR
    UI["Browser"]
    subgraph App["Next.js on Vercel"]
        BIDS["lib/bids.ts<br/>place a bid"]
        AUC["lib/auctions.ts<br/>read, close, relist"]
        LAB["lib/lab.ts<br/>naive vs. safe experiment"]
        DBM["lib/db.ts<br/>connection and isolation level"]
    end
    DB[("Aurora DSQL<br/>or PostgreSQL")]

    UI -- "POST /api/auctions/:id/bids" --> BIDS
    UI -- "GET /api/auctions/:id, every 750 ms" --> AUC
    UI -- "POST /api/lab, streamed" --> LAB
    LAB --> BIDS
    BIDS --> DBM
    AUC --> DBM
    DBM --> DB
```

## Placing a bid

Each bid is one transaction at snapshot isolation (PostgreSQL's `REPEATABLE READ`,
which is also DSQL's fixed level):

1. Read the auction row, and check that the bidder exists.
2. Reject if the lot isn't live, the clock has run out, or the bid is below the
   current price plus the increment. Prices are compared in integer cents.
3. Insert the bid.
4. Update the auction's price, high bidder and, inside the anti-snipe window, its
   end time.

Every accepted bid writes the same auction row, so concurrent bids always conflict
and the database aborts all but one with SQLSTATE `40001`. The aborted ones retry
from step 1, up to 25 times, then return HTTP 503.

| | Aurora DSQL | PostgreSQL |
|---|---|---|
| Locks | None | Row lock on update |
| Conflict appears | At `COMMIT` | At `UPDATE`, after waiting |
| Isolation | Fixed at `REPEATABLE READ` | Must be requested; the default allows lost updates |
| Connections | New per request, using an IAM token | Pooled per server instance |

## Closing a lot

There is no scheduler. The first read after a lot's clock runs out closes it with
one conditional update:

```sql
UPDATE auctions SET status = 'ended'
 WHERE status = 'live' AND ends_at <= now()
```

A bid that lands first and extends the clock makes the condition false, so the lot
stays open. Closing also writes the auction row, so it conflicts with in-flight
bids the same way they conflict with each other.

Demo lots reopen three minutes after they end, so the public floor is never empty.
The reopening update repeats its condition, so when several requests try at once
only one succeeds.

## Data model

| Table | Holds |
|---|---|
| `users` | Seeded bidders |
| `auctions` | One row per lot: price, high bidder, clock and anti-snipe settings |
| `bids` | Every accepted bid; append-only while a lot is open |

The current price is stored on `auctions` rather than computed from `bids`. That
makes reads cheap, and it gives concurrent bids a shared row to conflict on, which
is what makes the design correct.

There are no foreign keys, because DSQL didn't support them when the schema was
written. The bid transaction checks both references itself.

## If this had to scale

These are ideas, not things that exist in the repo.

- **Reads:** push updates over WebSockets or server-sent events instead of polling.
- **Bids on one lot:** the hot row is the ceiling. Dropping bids that are already
  too low before they open a transaction would remove most of the contention.
- **Regions:** multi-region DSQL keeps one consistent price, at the cost of
  cross-region latency on every commit.
