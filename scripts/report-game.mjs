/**
 * Downloads a player report's saved game, or lists the reports held past a
 * day's cap. How to use it, and the rest of looking after player reports, is
 * in docs/player-reports.md.
 *
 *   npm run report-game 312                    # issue #312's game, as report-312.json
 *   npm run report-game -- --held              # reports held on roaringsteel.com
 *   npm run report-game -- --held --preview    # those held on dev.roaringsteel.com
 *
 * Add --local to either to use what `npx wrangler dev` keeps instead.
 *
 * Asks Cloudflare through Wrangler, so it needs a Cloudflare login the
 * first time (`npx wrangler login`); --local needs none. A saved game is
 * written to the current folder, unzipped, ready for the game's Load Game.
 * Both sites keep saved games in the same bucket, so one issue number is
 * enough to find any; held reports are kept by each site's own database.
 */

import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

/** The bucket the Worker keeps saved games in (see wrangler.jsonc) */
const BUCKET = 'roaring-steel-report-games'

/** The held reports, oldest first */
const HELD_SQL =
  'SELECT day, kind, message, email, version, browser, board FROM held_reports ORDER BY day, rowid'

/**
 * Stops with a message.
 * @param {string} message - What went wrong
 */
function fail(message) {
  console.error(message)
  process.exit(1)
}

/**
 * Runs Wrangler, its own messages (a login, say) still showing.
 * @param {Array<string>} args - Wrangler's arguments
 * @returns {Buffer} What it printed
 */
function wrangler(args) {
  return execFileSync('npx', ['wrangler', ...args], {
    stdio: ['inherit', 'pipe', 'inherit'],
    // A saved game is a megabyte or two
    maxBuffer: 64 * 1024 * 1024
  })
}

const args = process.argv.slice(2)
const options = new Set(args.filter((arg) => arg.startsWith('--')))
const numbers = args.filter((arg) => !arg.startsWith('--'))
const unknown = [...options].filter(
  (option) => !['--held', '--preview', '--local'].includes(option)
)
if (unknown.length > 0)
  fail(`Unknown option: ${unknown.join(' ')}. Use --held, --preview or --local.`)
const where = options.has('--local') ? '--local' : '--remote'

if (options.has('--held')) {
  if (numbers.length > 0) fail('--held lists every held report; leave out the issue number.')
  const env = options.has('--preview') ? 'preview' : ''
  const answer = JSON.parse(
    wrangler(['d1', 'execute', 'REPORTS', where, `--env=${env}`, '--json', '--command', HELD_SQL])
  )
  const rows = answer[0]?.results ?? []
  if (rows.length === 0) console.log('No held reports.')
  for (const { day, kind, message, email, version, browser, board } of rows) {
    console.log(`\n${day} · ${kind} · ${version} · ${board ?? 'no game'} · ${email ?? 'no email'}`)
    console.log(`  ${browser ?? 'browser not given'}`)
    console.log(message.replace(/^/gm, '  > '))
  }
} else {
  if (options.has('--preview'))
    fail('--preview goes with --held; saved games are found by issue number alone.')
  if (numbers.length !== 1 || !/^[1-9]\d*$/.test(numbers[0])) {
    fail('Give one issue number: npm run report-game 312')
  }
  const number = numbers[0]
  let save
  try {
    save = gunzipSync(
      wrangler(['r2', 'object', 'get', `${BUCKET}/${number}.json.gz`, where, '--pipe'])
    )
  } catch {
    fail(`Issue #${number} has no saved game (or it couldn't be read).`)
  }
  // In the folder the command was typed in: npm runs scripts from the repo's
  const file = join(process.env.INIT_CWD ?? process.cwd(), `report-${number}.json`)
  writeFileSync(file, save)
  console.log(`Saved issue #${number}'s game as ${file}. Open it with Load Game → Load from file.`)
}
