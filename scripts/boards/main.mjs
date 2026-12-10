/**
 * The Board Builder's Run (scripts/boards/main.mjs)
 *
 * Builds the boards one after another, checks each, and writes the ones
 * that pass, with a manifest listing them all. Started by
 * scripts/build-boards.mjs, which sets up the network and loads this
 * through Vite so it can use the game's code.
 *
 * What it writes, in the output folder (`board-build/` unless told
 * otherwise; never committed):
 * - `boards/<name>-<hash>.json.gz`: one file per board (see
 *   composables/setup/boardFile.js), gzipped. The hash is of the file's
 *   contents, so a file's name changes whenever its contents do: a file,
 *   once published, never changes and can be kept by browsers forever.
 *   Older files are left in place, so a saved game can still find the board
 *   it was played on. A board whose data hasn't changed gets the same file,
 *   under the same name.
 * - `manifest-v<version>.json`: every board's current file for the board
 *   build version in the code (see `BOARD_BUILD_VERSION` in boardFile.js),
 *   with its counts, when it was built and the years its data comes from.
 *   The game reads the manifest of its own version. A board that fails its
 *   checks keeps its previous entry, and so its previous file (see
 *   checks.mjs). The manifests of earlier versions are left as they are,
 *   for the code still at those versions.
 * - `report.json`: what this run did to each board it built, and why any
 *   failed. A board that failed on its counts alone, which a run accepting
 *   the changes should pass, is marked `onlyCountsMoved`.
 * - `summary.json`: the report in words, as the title and body of the
 *   GitHub issue the monthly refresh opens (see `refreshSummary`).
 * - `check.json`, from a check alone (`checkBoards`): whether the boards
 *   need rebuilding, and why.
 *
 * The manifest and the report are written again after every board, so a
 * run stopped partway keeps the boards it finished.
 *
 * The monthly refresh (#199, .github/workflows/refresh-boards.yml) first
 * checks whether the government has published newer data than the boards
 * were built from (see sources.mjs), and rebuilds every board only if so.
 * A run that builds every board looks the newest data up as it starts,
 * and records it in the manifest (`sources`) once every board is rebuilt
 * and passes, for the next check to compare with. A board whose data
 * hasn't changed comes out the same file, so a refresh publishes only the
 * boards that did change.
 *
 * A refresh too long for one go (the first, which downloads everything)
 * runs in parts: each stops starting boards after a time limit, and the
 * next carries on, skipping the boards rebuilt since the refresh began
 * (`since`). The manifest keeps the data the first part looked up
 * (`pending`) until the last part records it.
 *
 * Each board's counts are compared with its last build (see
 * `changeProblems` in checks.mjs): the one in this version's manifest, or,
 * on the first run after the version is raised, the one in the newest
 * earlier manifest.
 *
 * A board that fails for a failed request is tried once more at the end of
 * the run, after a pause (`SECOND_PASS_PAUSE_MS`), in case it only caught a
 * server at a bad time.
 *
 * The run exits with code 1 if any board failed, so a scheduled job knows.
 *
 * @module scripts/boards/main
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import {
  boardKey,
  boardGroupings,
  boardStates,
  boardsFor,
  lower48Outlines
} from '@/composables/setup/boards'
import {
  BOARD_BUILD_VERSION,
  decodeBoardFile,
  encodeBoardFile,
  manifestName
} from '@/composables/setup/boardFile'
import { buildBoard } from './buildBoard.mjs'
import {
  badNumbers,
  changeProblems,
  gridProblems,
  lostCellProblems,
  requestProblems,
  townProblems
} from './checks.mjs'
import { fetchSources, refreshCheck } from './sources.mjs'

/**
 * Every board the Area Select screen offers, each once: the same states
 * make the same board under whichever grouping offers them (see `boardKey`),
 * so a board offered twice is built once, under the first grouping's name.
 * @param {Array<Object>} stateFeatures - Every state's outline, from
 *   us-states.geojson
 * @returns {Array<Object>} The boards, in the order the screen offers them
 */
export function everyBoard(stateFeatures) {
  const outlines = lower48Outlines(stateFeatures)
  const byKey = new Map()
  boardGroupings().forEach(({ id }) =>
    boardsFor(id, outlines).forEach((board) => {
      const key = boardKey(board)
      if (!byKey.has(key)) byKey.set(key, board)
    })
  )
  return [...byKey.values()]
}

/**
 * The boards asked for by name or key ("Iowa", "New England", "19",
 * "states:09,23,25"), matched without regard to case.
 * @param {Array<Object>} boards - Every board
 * @param {Array<string>} wanted - Names or keys; empty for every board
 * @returns {Array<Object>} The boards asked for, in their usual order
 * @throws {Error} When something asked for names no board
 */
export function pickBoards(boards, wanted) {
  if (wanted.length === 0) return boards
  const matches = (board, name) =>
    boardKey(board) === name || board.properties.NAME.toLowerCase() === name.toLowerCase()
  const unknown = wanted.filter((name) => !boards.some((board) => matches(board, name)))
  if (unknown.length > 0) throw new Error(`No board named: ${unknown.join(', ')}`)
  return boards.filter((board) => wanted.some((name) => matches(board, name)))
}

/**
 * A board's file name, from its name and contents: "new-england-1a2b3c4d5e6f".
 * @param {string} name - The board's name
 * @param {Buffer} contents - The file's contents, gzipped
 * @returns {string} The file name, without its folder
 */
export function boardFileName(name, contents) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  const hash = createHash('sha256').update(contents).digest('hex').slice(0, 12)
  return `${slug}-${hash}.json.gz`
}

/**
 * Everything wrong with a newly built board itself (see checks.mjs): all
 * but how far its counts moved from its previous build, which the run
 * checks apart (see `buildBoards`).
 * @param {Object} built - What `buildBoard` returned
 * @param {Array<string>} failedRequests - Its requests that failed (see
 *   `requestProblems` in checks.mjs)
 * @returns {Array<string>} What is wrong; empty if nothing is
 */
function boardProblems({ file, stats, lostCells }, failedRequests) {
  return [
    ...failedRequests,
    ...lostCellProblems(lostCells),
    ...badNumbers(file).map((path) => `Not a number at ${path}`),
    ...gridProblems(file.grid.grid),
    ...townProblems(stats)
  ]
}

/**
 * A board file, gzipped, once it has been read back and found to hold
 * exactly what was written.
 * @param {Object} file - The board file's contents
 * @returns {{contents: Buffer}|{error: string}} The gzipped file, or what
 *   went wrong reading it back
 */
function packBoardFile(file) {
  const json = encodeBoardFile(file)
  const contents = gzipSync(json, { level: 9 })
  try {
    const readBack = encodeBoardFile(decodeBoardFile(gunzipSync(contents).toString('utf8')))
    if (readBack === json) return { contents }
  } catch (e) {
    return { error: `The board file can't be read back: ${e.message}` }
  }
  return { error: "The board file doesn't read back as it was written" }
}

/**
 * The manifest of the newest build version before this one that has one,
 * for comparing each board's counts with on the first run after the
 * version is raised (see the module's notes).
 * @param {string} outDir - The output folder
 * @param {number} version - This run's build version
 * @returns {Promise<Object>} That manifest, or one listing no boards
 */
export async function earlierManifest(outDir, version) {
  for (let earlier = version - 1; earlier >= 1; earlier--) {
    const manifest = await readJson(join(outDir, manifestName(earlier)), null)
    if (manifest) return manifest
  }
  return { boards: {} }
}

/** Reads a JSON file, or returns `fallback` if there isn't one */
async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw e
  }
}

/**
 * How long a run waits before trying its failed boards again, in ms (see
 * `buildBoards`): time for a struggling server to recover, as it did
 * within the hour in the first refresh (#211).
 */
export const SECOND_PASS_PAUSE_MS = 15 * 60 * 1000

/** Waits a while */
function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Every state's outline, from the game's us-states.geojson */
async function stateFeatures(publicDir) {
  const geojson = await readFile(join(publicDir, 'data/us-states.geojson'), 'utf8')
  return JSON.parse(geojson).features
}

/** Each board's key and name, as the check lists them */
function boardList(boards) {
  return boards.map((board) => ({ key: boardKey(board), name: board.properties.NAME }))
}

/** Every state on any of the boards, by FIPS code */
function statesOf(boards) {
  return [...new Set(boards.flatMap((board) => boardStates(board)))]
}

/**
 * Whether a board was rebuilt at or after a time: its manifest entry's
 * build time. ISO times in UTC sort as text.
 * @param {Object|undefined} entry - The board's manifest entry
 * @param {string} since - An ISO time
 * @returns {boolean} True if it was
 */
export function rebuiltSince(entry, since) {
  return entry?.builtAt != null && entry.builtAt >= since
}

/** A board's counts, as the refresh's issue shows them */
function countsOf(stats) {
  return stats ? { towns: stats.towns, industries: stats.industries, cells: stats.cells } : null
}

/**
 * Looks up the newest data and decides whether the boards need rebuilding
 * (see `refreshCheck` in sources.mjs), without building anything. Writes
 * what it found to `check.json`, for the monthly refresh to read.
 * @param {Object} options
 * @param {string} options.outDir - Where the manifests are, and where to
 *   write
 * @param {string} options.publicDir - The game's public/ folder
 * @returns {Promise<Object>} What `check.json` holds: the build version,
 *   when it checked, whether to rebuild and why, and the newest sources
 * @throws {Error} When a lookup fails
 */
export async function checkBoards({ outDir, publicDir }) {
  const boards = everyBoard(await stateFeatures(publicDir))
  const manifest = await readJson(join(outDir, manifestName(BOARD_BUILD_VERSION)), { boards: {} })
  const sources = await fetchSources(statesOf(boards))
  const decision = refreshCheck({
    manifest,
    boards: boardList(boards),
    sources,
    buildVersion: BOARD_BUILD_VERSION
  })
  const check = {
    buildVersion: BOARD_BUILD_VERSION,
    checkedAt: new Date().toISOString(),
    ...decision,
    sources
  }
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, 'check.json'), JSON.stringify(check, null, 2))
  console.log(
    decision.needed
      ? `The boards need rebuilding:\n  ${decision.reasons.join('\n  ')}`
      : 'The boards are up to date with the newest data.'
  )
  return check
}

/** "1 board", "2 boards" */
function boardCount(count) {
  return `${count} board${count === 1 ? '' : 's'}`
}

/**
 * One count for the issue's table: "26", or "26 → 28" when it moved.
 * @param {Object} board - The board's report entry
 * @param {string} name - Which count: "towns", "industries" or "cells"
 * @returns {string} The count
 */
function countCell({ stats, previousStats }, name) {
  const was = previousStats?.[name]
  return was == null || was === stats[name] ? `${stats[name]}` : `${was} → ${stats[name]}`
}

/**
 * A run's report in words: the title and body of the GitHub issue the
 * monthly refresh opens, saying why it rebuilt, which boards changed and
 * how, which are new at this build version, which failed and why, and
 * whether the data they come from is now recorded. Only a run that changed,
 * added or failed a board is worth an issue;
 * one that rebuilt everything the same says so only in the run's log.
 * @param {Object} report - The run's report (see `buildBoards`)
 * @param {number} buildVersion - The build version it built
 * @returns {{title: string, body: string, worthAnIssue: boolean}} The issue
 */
export function refreshSummary(report, buildVersion) {
  const passed = report.boards.filter(({ passed }) => passed)
  const changed = passed.filter((board) => board.changed)
  const added = passed.filter((board) => board.isNew)
  const failed = report.boards.filter(({ passed }) => !passed)
  const version = `build version ${buildVersion}`
  let title
  if (failed.length > 0) title = `Board refresh: ${boardCount(failed.length)} failed (${version})`
  else if (added.length > 0 && changed.length === 0) {
    title = `Board refresh: ${boardCount(added.length)} built at ${version}`
  } else title = `Board refresh: ${boardCount(changed.length)} changed (${version})`

  const lines = []
  if (report.reasons?.length > 0) {
    lines.push('## Why', '', ...report.reasons.map((reason) => `- ${reason}`), '')
  }
  if (report.since && report.since !== report.startedAt) {
    lines.push(
      `This run carried on a refresh begun ${report.since}, skipping the boards rebuilt since then.`,
      ''
    )
  }
  /** A table of boards, with their counts against their last build */
  const table = (heading, boards) =>
    boards.length === 0
      ? []
      : [
          heading,
          '',
          '| Board | Towns | Industries | Cells | File |',
          '|---|---|---|---|---|',
          ...boards.map(
            (board) =>
              `| ${board.name} | ${countCell(board, 'towns')} | ${countCell(board, 'industries')} | ` +
              `${countCell(board, 'cells')} | ${board.file} |`
          ),
          ''
        ]
  lines.push(...table('## Changed', changed))
  // Counts against the earlier version's build, where there was one
  lines.push(...table(`## New at ${version}`, added))
  const unchanged = passed.length - changed.length - added.length
  if (unchanged > 0) lines.push(`${boardCount(unchanged)} rebuilt with no change.`, '')
  const triedAgain = report.boards.filter((board) => board.triedAgain)
  if (triedAgain.length > 0) {
    const outcome = ({ name, passed }) => `${name} (${passed ? 'passed' : 'failed again'})`
    lines.push(
      `Tried again after a pause, having failed at first: ${triedAgain.map(outcome).join(', ')}.`,
      ''
    )
  }
  if (failed.length > 0) {
    lines.push(
      '## Failed',
      '',
      "Each keeps its previous file. (The full problems are in the run's report.)",
      '',
      ...failed.flatMap(({ name, problems }) => [
        `- **${name}**`,
        ...problems.map((problem) => `  - ${problem.split('\n')[0]}`)
      ]),
      ''
    )
  }
  if (report.stopped) {
    lines.push(
      '## Stopped',
      '',
      `The run reached its time limit with ${boardCount(report.remaining.length)} left ` +
        `(${report.remaining.join(', ')}), which the next run builds.`,
      ''
    )
  }
  lines.push(
    report.sourcesRecorded
      ? 'The data these boards come from is recorded, so the next check rebuilds only when there is newer.'
      : "The data these boards come from isn't recorded, as not every board was rebuilt and passed, so the next check rebuilds them all again."
  )
  return {
    title,
    body: lines.join('\n'),
    worthAnIssue: changed.length > 0 || added.length > 0 || failed.length > 0
  }
}

/**
 * Builds the boards, and writes those that pass with the manifest and the
 * report (see the module's notes).
 * @param {Object} options
 * @param {string} options.outDir - Where to write
 * @param {string} options.publicDir - The game's public/ folder
 * @param {Array<string>} options.only - Names or keys of the boards to
 *   build; empty for all
 * @param {number} options.pauseMs - The pause between boards
 * @param {boolean} options.acceptChanges - Skip comparing each board with
 *   its previous build, for the run after a deliberate change to how boards
 *   are built, which moves the counts on purpose
 * @param {function(): Map} options.takeOutcomes - From the network: how the
 *   requests since the last call ended (see network.mjs)
 * @param {string|null} [options.since] - When the refresh this run carries
 *   on began (an ISO time): boards rebuilt since then are skipped. Null for
 *   a run of its own.
 * @param {number} [options.stopAfterMs] - How long to go on starting
 *   boards; once it's up, the run stops and lists the boards left
 * @param {number|null} [options.secondPassPauseMs] - How long to wait
 *   before trying the failed boards again (see `SECOND_PASS_PAUSE_MS`);
 *   null for no second pass
 * @returns {Promise<boolean>} True if every board built passed
 */
export async function buildBoards({
  outDir,
  publicDir,
  only,
  pauseMs,
  acceptChanges,
  takeOutcomes,
  since = null,
  stopAfterMs = Infinity,
  secondPassPauseMs = SECOND_PASS_PAUSE_MS
}) {
  const runStarted = Date.now()
  const allBoards = everyBoard(await stateFeatures(publicDir))
  const boards = pickBoards(allBoards, only)
  const boardsDir = join(outDir, 'boards')
  await mkdir(boardsDir, { recursive: true })

  const manifestPath = join(outDir, manifestName(BOARD_BUILD_VERSION))
  const manifest = await readJson(manifestPath, { boards: {} })
  // What each board is compared with when this version has no build of it yet
  const earlier = await earlierManifest(outDir, BOARD_BUILD_VERSION)
  const startedAt = new Date(runStarted).toISOString()
  const report = {
    startedAt,
    since: since ?? startedAt,
    acceptChanges,
    reasons: [],
    boards: []
  }

  // A run of every board looks up the newest data first, to record once
  // every board is rebuilt from it (see the module's notes). A run of a few
  // boards can't vouch for the rest, so it records nothing.
  let sources = null
  if (only.length === 0) {
    let newest = null
    try {
      newest = await fetchSources(statesOf(allBoards))
      report.reasons = refreshCheck({
        manifest,
        boards: boardList(allBoards),
        sources: newest,
        buildVersion: BOARD_BUILD_VERSION
      }).reasons
    } catch (e) {
      console.warn(`Couldn't look up the newest data, so this run won't record it: ${e.message}`)
      report.reasons = [`The newest data couldn't be looked up (${e.message})`]
    }
    // A refresh in parts records the data its first part looked up, which
    // the manifest keeps meanwhile (`pending`): the boards built in that part
    // were built from it. Newer data out since then is left for the next
    // check to find. A part with no record of the first's data (its lookup
    // failed) can't vouch for those boards, so records nothing.
    if (since) {
      sources = manifest.pending?.since === since ? manifest.pending.sources : null
    } else {
      sources = newest
      if (sources) manifest.pending = { since: report.since, sources }
    }
  }
  /** Whether a board was rebuilt in this refresh, by this run or one before */
  const isDone = (board) => rebuiltSince(manifest.boards[boardKey(board)], report.since)

  /** Writes the manifest and the report as they stand */
  async function save() {
    manifest.buildVersion = BOARD_BUILD_VERSION
    manifest.updatedAt = new Date().toISOString()
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2))
    report.updatedAt = manifest.updatedAt
    await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2))
  }

  /**
   * Builds one board and checks it. One that passes is written out and
   * entered in the manifest; either way, returns its entry for the report.
   * @param {Object} board - The board's feature (see `everyBoard`)
   * @param {string} label - Where it comes in the run, for the log
   * @returns {Promise<Object>} Its entry in the report
   */
  async function buildOne(board, label) {
    const key = boardKey(board)
    const name = board.properties.NAME
    const started = Date.now()
    console.log(`${label} ${name} (${key})…`)

    takeOutcomes()
    let built
    try {
      built = await buildBoard(board)
    } catch (e) {
      built = { error: `The build stopped: ${e.stack ?? e}` }
    }
    const outcomes = takeOutcomes()
    const seconds = Math.round((Date.now() - started) / 1000)
    const requests = outcomes.size

    const lastBuild = manifest.boards[key] ?? earlier.boards?.[key]
    const previous = acceptChanges ? null : (lastBuild?.stats ?? null)
    const failedRequests = requestProblems(outcomes)
    const ownProblems = built.error
      ? [built.error, ...failedRequests]
      : boardProblems(built, failedRequests)
    // How far its counts moved from its previous build, kept apart: a board
    // that fails on those alone would pass with them accepted, which is
    // worth saying when they moved on purpose (see `onlyCountsMoved`)
    const countProblems = built.error ? [] : changeProblems(built.stats, previous)
    const problems = [...ownProblems, ...countProblems]
    const packed = problems.length > 0 ? null : packBoardFile(built.file)
    if (packed?.error) problems.push(packed.error)
    if (problems.length > 0) {
      console.log(`  failed after ${seconds}s:\n    ${problems.join('\n    ')}`)
      // Failed on its counts alone, so a run accepting the changes should
      // pass it (unless its file then fails to pack, which isn't tried for
      // a board already failing). A board that also failed otherwise (say a
      // download, which can move its counts too) wouldn't, so the
      // refresh's issue suggests accepting the changes only for boards like
      // this one.
      const onlyCountsMoved = problems.length === countProblems.length
      // A request of its failed: it may only have caught a server at a bad
      // time, so is worth trying again (see the second pass)
      const requestsFailed = failedRequests.length > 0
      return {
        key,
        name,
        passed: false,
        seconds,
        requests,
        problems,
        onlyCountsMoved,
        requestsFailed
      }
    }

    const { contents } = packed
    const fileName = boardFileName(name, contents)
    await writeFile(join(boardsDir, fileName), contents)
    // The same data makes the same file, under the same name. A board this
    // version hasn't built before is new instead: its file differs from the
    // earlier version's whatever its data, as the file holds the version.
    const isNew = !manifest.boards[key]
    const changed = !isNew && lastBuild.file !== `boards/${fileName}`
    manifest.boards[key] = {
      name,
      states: built.file.board.states,
      file: `boards/${fileName}`,
      bytes: contents.length,
      builtAt: new Date().toISOString(),
      dataWindow: built.file.dataWindow,
      landCoverYear: built.file.grid.landCoverYear,
      stats: built.stats
    }
    const kb = Math.round(contents.length / 1024)
    console.log(
      `  ${built.stats.towns} towns, ${built.stats.cells} cells, ${kb} KB, ${requests} requests, ${seconds}s`
    )
    return {
      key,
      name,
      passed: true,
      seconds,
      requests,
      file: fileName,
      changed,
      isNew,
      stats: countsOf(built.stats),
      previousStats: countsOf(lastBuild?.stats)
    }
  }

  let attempted = 0
  for (const [index, board] of boards.entries()) {
    const name = board.properties.NAME
    const label = `[${index + 1}/${boards.length}]`
    if (since && isDone(board)) {
      console.log(`${label} ${name}: rebuilt earlier in this refresh`)
      continue
    }
    if (Date.now() - runStarted >= stopAfterMs) {
      report.stopped = true
      report.remaining = boards
        .slice(index)
        .filter((left) => !isDone(left))
        .map((left) => left.properties.NAME)
      console.log(`Out of time, with ${boardCount(report.remaining.length)} left.`)
      break
    }
    if (attempted > 0) await pause(pauseMs)
    attempted++
    report.boards.push(await buildOne(board, label))
    await save()
  }

  // The second pass (#213): a board whose requests failed may only have
  // caught a server at a bad time, so after a pause long enough for it to
  // recover, each is tried once more, if there's time left. Not one that
  // failed otherwise (on its counts, say, or a fault in the code), which
  // would only fail the same way again; nor in a run that ran out of time,
  // or one with no servers to recover.
  const failedFirst = report.boards.filter((entry) => !entry.passed && entry.requestsFailed)
  const timeForIt = Date.now() + (secondPassPauseMs ?? 0) - runStarted < stopAfterMs
  if (failedFirst.length > 0 && secondPassPauseMs !== null && !report.stopped && timeForIt) {
    const minutes = Math.round(secondPassPauseMs / 60000)
    console.log(`Trying ${boardCount(failedFirst.length)} again in ${minutes} minutes…`)
    await pause(secondPassPauseMs)
    for (const [index, entry] of failedFirst.entries()) {
      // Those it has no time for keep their first failure
      if (Date.now() - runStarted >= stopAfterMs) break
      if (index > 0) await pause(pauseMs)
      const board = boards.find((candidate) => boardKey(candidate) === entry.key)
      const again = await buildOne(board, `[again ${index + 1}/${failedFirst.length}]`)
      report.boards[report.boards.indexOf(entry)] = { ...again, triedAgain: true }
      await save()
    }
  }

  // Every board rebuilt from the newest data and passed: that data is what
  // the boards now come from
  if (sources && !report.stopped && allBoards.every(isDone)) {
    manifest.sources = sources
    delete manifest.pending
    report.sourcesRecorded = true
  }
  report.finished = true
  await save()
  const summary = refreshSummary(report, BOARD_BUILD_VERSION)
  await writeFile(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2))

  const failed = report.boards.filter(({ passed }) => !passed)
  console.log(
    `${report.boards.length - failed.length} of ${report.boards.length} boards built and passed.` +
      (failed.length > 0 ? ` Failed: ${failed.map(({ name }) => name).join(', ')}` : '')
  )
  return failed.length === 0
}
