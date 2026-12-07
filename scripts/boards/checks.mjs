/**
 * Board Checks (scripts/boards/checks.mjs)
 *
 * Whether a newly built board is fit to publish. A board fails if anything
 * about it looks off, and a failed board is not published: the previous
 * build of it stays in use (see main.mjs). Better a board a few months old
 * than one with a hole in it.
 *
 * A board fails when:
 * - any request made while building it failed (see `isFailure` in
 *   network.mjs), even one the game would have played on without (a
 *   missing industry, a patch of terrain);
 * - its grid lost cells to downloads that failed (a game plays on with a
 *   few such holes, but they would be in every game on the board);
 * - it has no cells, or no towns, or one of its states has no town sites;
 * - one of its grid's cells on the board has no height, no land cover or no
 *   roughness, or the file holds a number that isn't a number (NaN or
 *   infinity, which JSON would quietly turn into null);
 * - compared with its previous build: its town count changed by more than
 *   10%, its industry count by more than 15%, or its count of cells changed
 *   at all while its outline and cell size didn't (the same outline cut the
 *   same way should give the same cells).
 *
 * Each check returns what it found wrong, in words for the build's report;
 * an empty list means the board passed.
 *
 * @module scripts/boards/checks
 */

import { isFailure } from './network.mjs'

/** The most a board's town count may change between builds, as a share */
export const MAX_TOWN_CHANGE = 0.1

/** The most a board's industry count may change between builds, as a share */
export const MAX_INDUSTRY_CHANGE = 0.15

/**
 * The requests that failed while a board was built.
 * @param {Map<string, number|string>} outcomes - How each address asked for
 *   ended (see network.mjs)
 * @returns {Array<string>} One line per failed request
 */
export function requestProblems(outcomes) {
  return [...outcomes]
    .filter(([, outcome]) => isFailure(outcome))
    .map(([url, outcome]) => `Request failed (${outcome}): ${url}`)
}

/**
 * The cells the grid lost to downloads that failed: a tile or picture that
 * didn't come, came as something else (an error page), or wouldn't decode.
 * Those cells are left off the board, as the sea is, so the grid alone
 * can't show them (see `lostCells` in stores/grid.js).
 * @param {{elevation: number, landCover: number}} lost - Cells lost, per source
 * @returns {Array<string>} One line per source that lost cells
 */
export function lostCellProblems(lost) {
  return Object.entries(lost)
    .filter(([, count]) => count > 0)
    .map(([source, count]) => `${count} cells lost their ${source} to failed downloads`)
}

/**
 * Where in some data there is a number that isn't one: NaN or infinity.
 * Typed arrays are left alone (the grid's are checked cell by cell in
 * `gridProblems`, as a hole's height is NaN on purpose).
 * @param {*} value - Plain data
 * @param {string} [path] - Where `value` is, for the report
 * @returns {Array<string>} The path of each bad number
 */
export function badNumbers(value, path = '') {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [path || '(top)']
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return []
  return Object.entries(value).flatMap(([key, item]) => badNumbers(item, `${path}/${key}`))
}

/**
 * What is wrong with a board's grid: no cells at all, or a cell on the board
 * missing its terrain. (A hole has none, by design: see cellGrid.js.) A
 * cell's land cover cost is 0 only when it's water, which bridges price
 * instead.
 * @param {Object} grid - The grid (see cellGrid.js)
 * @returns {Array<string>} What is wrong
 */
export function gridProblems(grid) {
  if (!grid || !(grid.count > 0)) return ['The grid has no cells']
  const problems = []
  const counts = { elevation: 0, landCover: 0, roughness: 0 }
  for (let i = 0; i < grid.present.length; i++) {
    if (!grid.present[i]) continue
    if (!Number.isFinite(grid.elevation[i])) counts.elevation++
    if (grid.landCover[i] === 0 && !grid.water[i]) counts.landCover++
    if (!Number.isFinite(grid.roughness[i])) counts.roughness++
  }
  Object.entries(counts).forEach(([what, count]) => {
    if (count > 0) problems.push(`${count} cells on the board have no ${what}`)
  })
  return problems
}

/**
 * What is wrong with a board's towns: none on the board, or a state with no
 * town sites.
 * @param {Object} stats - The board's counts (see buildBoard.mjs)
 * @returns {Array<string>} What is wrong
 */
export function townProblems(stats) {
  const problems = []
  if (!(stats.towns > 0)) problems.push('The board has no towns')
  Object.entries(stats.sites).forEach(([state, count]) => {
    if (!(count > 0)) problems.push(`State ${state} has no town sites`)
  })
  return problems
}

/**
 * How far a count moved, as a share of where it was.
 * @param {number} now - The new count
 * @param {number} before - The old count
 * @returns {number} The change's size, as a share (0.1 for 10%)
 */
function shareChanged(now, before) {
  if (before === 0) return now === 0 ? 0 : Infinity
  return Math.abs(now - before) / before
}

/**
 * What changed too much since the board's previous build.
 * @param {Object} stats - The new build's counts (see buildBoard.mjs)
 * @param {Object|null} previous - The previous build's counts, or null for a
 *   board built for the first time
 * @returns {Array<string>} What changed too much
 */
export function changeProblems(stats, previous) {
  if (!previous) return []
  const problems = []
  const percent = (share) => `${Math.round(share * 100)}%`

  const townChange = shareChanged(stats.towns, previous.towns)
  if (townChange > MAX_TOWN_CHANGE) {
    problems.push(
      `Towns changed by ${percent(townChange)} (${previous.towns} → ${stats.towns}), more than ${percent(MAX_TOWN_CHANGE)}`
    )
  }

  const industryChange = shareChanged(stats.industries, previous.industries)
  if (industryChange > MAX_INDUSTRY_CHANGE) {
    problems.push(
      `Industries changed by ${percent(industryChange)} (${previous.industries} → ${stats.industries}), more than ${percent(MAX_INDUSTRY_CHANGE)}`
    )
  }

  const sameCut =
    stats.cellSize === previous.cellSize &&
    stats.bounds.every((edge, i) => edge === previous.bounds[i])
  if (sameCut && stats.cells !== previous.cells) {
    problems.push(
      `Cells changed (${previous.cells} → ${stats.cells}) though the outline and cell size didn't`
    )
  }
  return problems
}
