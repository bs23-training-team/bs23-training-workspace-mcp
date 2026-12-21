-- Identity (E01): remember the refresh token a session had just before its last rotation, and when that rotation
-- happened. A refresh whose response never reached the browser (timeout, proxy, reload) presents that previous token;
-- for a short grace window the API accepts it once more and issues a new pair, instead of treating it as theft.
-- Only hashes are stored. Additive: two new nullable columns, no drop, no data change, no backfill.

ALTER TABLE "Session"
  ADD COLUMN "previousRefreshHash" TEXT,
  ADD COLUMN "refreshRotatedAt" TIMESTAMP(3);
