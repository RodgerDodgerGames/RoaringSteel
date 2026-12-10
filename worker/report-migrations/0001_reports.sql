-- The player reports' database (see worker/reports.js).

-- Counts of reports, for the limits: one row per sender per hour, keyed
-- "sender:" and a keyed hash of their IP address and the hour, and one row
-- per day, keyed "day:YYYY-MM-DD". Each row is deleted once `expires` (the
-- end of its hour or day, an ISO time in UTC) has passed.
CREATE TABLE report_counts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires TEXT NOT NULL
);

-- Reports sent after the day's cap was reached, kept unfiled and without
-- their saved games (`npm run report-game -- --held` lists them). Keyed by
-- a random id; `day` is the date (UTC) each arrived.
CREATE TABLE held_reports (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  email TEXT,
  version TEXT NOT NULL,
  browser TEXT,
  board TEXT
);
