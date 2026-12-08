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
 *   failed.
 *
 * The manifest and the report are written again after every board, so a
 * run stopped partway keeps the boards it finished.
 *
 * Each board's counts are compared with its last build (see
 * `changeProblems` in checks.mjs): the one in this version's manifest, or,
 * on the first run after the version is raised, the one in the newest
 * earlier manifest.
 *
 * The run exits with code 1 if any board failed, so a scheduled job knows.
 *
 * @module scripts/boards/main
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { boardKey, boardGroupings, boardsFor, lower48Outlines } from '@/composables/setup/boards'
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
 * Everything wrong with a newly built board (see checks.mjs).
 * @param {Object} built - What `buildBoard` returned
 * @param {Map} outcomes - How each request made for it ended
 * @param {Object|null} previous - The board's previous counts, or null to
 *   skip comparing with them
 * @returns {Array<string>} What is wrong; empty if it passed
 */
function boardProblems({ file, stats, lostCells }, outcomes, previous) {
  return [
    ...requestProblems(outcomes),
    ...lostCellProblems(lostCells),
    ...badNumbers(file).map((path) => `Not a number at ${path}`),
    ...gridProblems(file.grid.grid),
    ...townProblems(stats),
    ...changeProblems(stats, previous)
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

/** Waits a while */
function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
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
 * @returns {Promise<boolean>} True if every board built passed
 */
export async function buildBoards({
  outDir,
  publicDir,
  only,
  pauseMs,
  acceptChanges,
  takeOutcomes
}) {
  const { features } = JSON.parse(await readFile(join(publicDir, 'data/us-states.geojson'), 'utf8'))
  const boards = pickBoards(everyBoard(features), only)
  const boardsDir = join(outDir, 'boards')
  await mkdir(boardsDir, { recursive: true })

  const manifestPath = join(outDir, manifestName(BOARD_BUILD_VERSION))
  const manifest = await readJson(manifestPath, { boards: {} })
  // What each board is compared with when this version has no build of it yet
  const earlier = await earlierManifest(outDir, BOARD_BUILD_VERSION)
  const report = { startedAt: new Date().toISOString(), acceptChanges, boards: [] }

  /** Writes the manifest and the report as they stand */
  async function save() {
    manifest.buildVersion = BOARD_BUILD_VERSION
    manifest.updatedAt = new Date().toISOString()
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2))
    report.updatedAt = manifest.updatedAt
    await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2))
  }

  for (const [index, board] of boards.entries()) {
    if (index > 0) await pause(pauseMs)
    const key = boardKey(board)
    const name = board.properties.NAME
    const started = Date.now()
    console.log(`[${index + 1}/${boards.length}] ${name} (${key})…`)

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
    const problems = built.error
      ? [built.error, ...requestProblems(outcomes)]
      : boardProblems(built, outcomes, previous)
    const packed = problems.length > 0 ? null : packBoardFile(built.file)
    if (packed?.error) problems.push(packed.error)
    if (problems.length > 0) {
      console.log(`  failed after ${seconds}s:\n    ${problems.join('\n    ')}`)
      report.boards.push({ key, name, passed: false, seconds, requests, problems })
      await save()
      continue
    }

    const { contents } = packed
    const fileName = boardFileName(name, contents)
    await writeFile(join(boardsDir, fileName), contents)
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
    report.boards.push({ key, name, passed: true, seconds, requests, file: fileName })
    await save()
  }

  report.finished = true
  await save()

  const failed = report.boards.filter(({ passed }) => !passed)
  console.log(
    `${report.boards.length - failed.length} of ${report.boards.length} boards built and passed.` +
      (failed.length > 0 ? ` Failed: ${failed.map(({ name }) => name).join(', ')}` : '')
  )
  return failed.length === 0
}
