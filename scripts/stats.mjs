/**
 * Prints the anonymous game stats (see "Game stats" in README.md).
 *
 *   npm run stats                # the public site's stats
 *   npm run stats -- --preview   # the preview site's (dev.roaringsteel.com)
 *   npm run stats -- --local     # those kept by `npx wrangler dev`
 *
 * Asks the stats database through Wrangler, so it needs a Cloudflare login
 * the first time (`npx wrangler login`); --local needs none. Every query
 * goes in one request, and each answer prints as a table.
 *
 * Each query reads the whole events table (it has no indexes; see
 * worker/migrations/0001_events.sql). D1's free plan allows 5 million rows
 * read a day, so that only matters past about a million games.
 */

import { execFileSync } from 'node:child_process'

/**
 * The tables printed, each a title and the query that fills it. Kept to
 * plain SQL that SQLite (D1) runs as it is, one statement apiece.
 */
const REPORTS = [
  {
    title: 'By month',
    sql: `SELECT substr(day, 1, 7) AS month,
            SUM(kind = 'started') AS started,
            SUM(kind = 'finished') AS finished,
            SUM(kind = 'setupFailed') AS setup_failed
          FROM events GROUP BY month ORDER BY month DESC`
  },
  {
    title: 'Games by board',
    sql: `SELECT board_name AS board,
            SUM(kind = 'started') AS started,
            SUM(kind = 'started' AND prebuilt = 1) AS prebuilt,
            SUM(kind = 'finished') AS finished,
            SUM(kind = 'setupFailed') AS setup_failed
          FROM events GROUP BY board ORDER BY started DESC, board`
  },
  {
    title: 'Who wins',
    sql: `SELECT winner, COALESCE(winner_bot_kind, '') AS bot_kind, COUNT(*) AS games,
            ROUND(AVG(rounds), 1) AS avg_rounds, ROUND(AVG(minutes)) AS avg_minutes
          FROM events WHERE kind = 'finished'
          GROUP BY winner, winner_bot_kind ORDER BY games DESC`
  },
  {
    title: 'By players (people, computer players by kind)',
    sql: `SELECT people, bot_kinds,
            SUM(kind = 'started') AS started,
            SUM(kind = 'finished') AS finished,
            SUM(winner = 'bot') AS bot_wins,
            ROUND(AVG(rounds), 1) AS avg_rounds, ROUND(AVG(minutes)) AS avg_minutes
          FROM events WHERE kind IN ('started', 'finished')
          GROUP BY people, bot_kinds ORDER BY started DESC`
  },
  {
    title: 'By game settings',
    sql: `SELECT settings,
            SUM(kind = 'started') AS started,
            SUM(kind = 'finished') AS finished,
            ROUND(AVG(rounds), 1) AS avg_rounds, ROUND(AVG(minutes)) AS avg_minutes
          FROM events WHERE kind IN ('started', 'finished')
          GROUP BY settings ORDER BY started DESC`
  },
  {
    title: 'Setup failures by data source',
    sql: `SELECT source, COUNT(*) AS failures, COUNT(DISTINCT board) AS boards,
            SUM(prebuilt = 0) AS live_builds
          FROM events WHERE kind = 'setupFailed'
          GROUP BY source ORDER BY failures DESC`
  },
  {
    title: 'By version of the game',
    sql: `SELECT version,
            SUM(kind = 'started') AS started,
            SUM(kind = 'finished') AS finished,
            SUM(kind = 'setupFailed') AS setup_failed
          FROM events GROUP BY version ORDER BY version DESC`
  }
]

/**
 * Wrangler's arguments for where to ask, from this script's own.
 * @param {Array<string>} args - The arguments after `npm run stats --`
 * @returns {Array<string>} The database to ask, and where
 */
function whereToAsk(args) {
  const unknown = args.filter((arg) => !['--preview', '--local'].includes(arg))
  if (unknown.length > 0) {
    console.error(`Unknown option: ${unknown.join(' ')}. Use --preview, --local, or neither.`)
    process.exit(1)
  }
  const env = args.includes('--preview') ? 'preview' : ''
  return ['STATS', args.includes('--local') ? '--local' : '--remote', `--env=${env}`]
}

const answers = JSON.parse(
  execFileSync(
    'npx',
    [
      'wrangler',
      'd1',
      'execute',
      ...whereToAsk(process.argv.slice(2)),
      '--json',
      '--command',
      REPORTS.map(({ sql }) => sql).join(';\n')
    ],
    // Wrangler's own messages (the login, say) still show; only its answer
    // is read here
    { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] }
  )
)

REPORTS.forEach(({ title }, index) => {
  console.log(`\n${title}`)
  const rows = answers[index]?.results ?? []
  if (rows.length === 0) console.log('  (none yet)')
  else console.table(rows)
})
