-- GavelLive schema. Runs unchanged on Aurora DSQL and on PostgreSQL.
--
-- * scripts/db-push.mjs runs statements one at a time (DSQL allows one DDL
--   statement per transaction) and drops the ASYNC keyword on PostgreSQL.
-- * No foreign keys: DSQL had none when this was written. placeBid() checks that
--   the bidder and auction exist inside the bid transaction instead.

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id   TEXT NOT NULL,            -- id from an auth provider (seeded in the demo)
  email         TEXT NOT NULL,
  display_name  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auctions (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id               UUID NOT NULL,           -- -> users.id (app-enforced)
  title                   TEXT NOT NULL,
  description             TEXT,
  image_url               TEXT,
  starting_price          NUMERIC(12,2) NOT NULL,
  bid_increment           NUMERIC(12,2) NOT NULL DEFAULT 1.00,
  reserve_price           NUMERIC(12,2),
  current_high_bid        NUMERIC(12,2),
  current_high_bidder_id  UUID,                    -- -> users.id (app-enforced)
  status                  TEXT NOT NULL DEFAULT 'live',  -- live | ended
  anti_snipe_window_secs  INTEGER NOT NULL DEFAULT 30,
  anti_snipe_extend_secs  INTEGER NOT NULL DEFAULT 30,
  starts_at               TIMESTAMPTZ,
  ends_at                 TIMESTAMPTZ NOT NULL,
  relist_secs             INTEGER,                 -- demo lots reopen for this long; NULL = never
  is_lab                  BOOLEAN NOT NULL DEFAULT false,  -- throwaway Concurrency Lab lot
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bids (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id  UUID NOT NULL,               -- -> auctions.id (app-enforced)
  bidder_id   UUID NOT NULL,               -- -> users.id (app-enforced)
  amount      NUMERIC(12,2) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ASYNC IF NOT EXISTS idx_users_external_id
  ON users (external_id);
CREATE INDEX ASYNC IF NOT EXISTS idx_auctions_status_ends_at
  ON auctions (status, ends_at);
CREATE INDEX ASYNC IF NOT EXISTS idx_bids_auction_created
  ON bids (auction_id, created_at);
