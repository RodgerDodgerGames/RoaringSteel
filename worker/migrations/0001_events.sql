-- The anonymous game stats (see worker/stats.js): one row per event the
-- game sends (see src/composables/gameStats.js).
--
-- No indexes: each would cost an extra row written per event against D1's
-- free daily allowance, and the stats are read rarely, by `npm run stats`,
-- which can afford to read the whole table.
--
-- Keyed by a random id, and WITHOUT ROWID so SQLite keeps no running number
-- of its own either: rows are stored in the order of their random ids, so
-- nothing records the order events arrived in (see worker/stats.js).
CREATE TABLE events (
  -- A random UUID, from the Worker
  id TEXT PRIMARY KEY NOT NULL,
  -- The date it arrived, "YYYY-MM-DD" (UTC). No time of day.
  day TEXT NOT NULL,
  -- "started", "finished" or "setupFailed"
  kind TEXT NOT NULL,
  -- The version of the game that sent it (package.json)
  version TEXT NOT NULL,
  -- The board's key: a state's FIPS code, or "states:" and a list of them
  board TEXT NOT NULL,
  -- The board's name, as the game shows it
  board_name TEXT NOT NULL,
  -- 1 for a prebuilt board, 0 for one built live
  prebuilt INTEGER NOT NULL,
  -- How many people, and computer players, played
  people INTEGER NOT NULL,
  bots INTEGER NOT NULL,
  -- The computer players by kind, as JSON: {"fast":1,"standard":2}
  bot_kinds TEXT NOT NULL,
  -- The game settings, as JSON: {"limitTownBuilders":true,...}
  settings TEXT NOT NULL,
  -- "finished" only: "person" or "bot", the winning computer player's kind,
  -- the rounds played, and the minutes played
  winner TEXT,
  winner_bot_kind TEXT,
  rounds INTEGER,
  minutes INTEGER,
  -- "setupFailed" only: the data source to blame (see src/config/stats.js)
  source TEXT
) WITHOUT ROWID;
