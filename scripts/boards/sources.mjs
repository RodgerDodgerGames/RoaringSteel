/**
 * The Data the Boards Come From (scripts/boards/sources.mjs)
 *
 * The prebuilt boards are refreshed only when the government publishes new
 * data (#199). This module looks up what is newest from each source, so the
 * monthly check can compare it with what the boards were last built from:
 *
 * - **Jobs data (QWI)**: each state's newest full year. It sets the state's
 *   data window, which every other source follows (see dataWindow.js), so a
 *   new year means new towns, industries and land cover year.
 * - **Population (ACS 5-year)**: the newest release. A state's towns take
 *   their people from the newest release in its window (see useCensus.js),
 *   so a new release can change them without the window moving.
 * - **Land cover (Annual NLCD)**: every year the server has maps for. A
 *   board takes the year closest to its window's middle (see
 *   `landCoverYearFor`), so a new year can change its terrain.
 *
 * Together these are a board set's "sources". A refresh that rebuilds every
 * board and passes records them in the manifest (see main.mjs), and the next
 * check rebuilds when the newest data differs from what was recorded.
 *
 * Loaded through Vite with the rest of the builder (see build-boards.mjs),
 * so it asks the servers with the game's own code and key, through the
 * builder's paced network.
 *
 * @module scripts/boards/sources
 */

import usStates from '@/config/usStates'
import { fetchDataWindow } from '@/composables/setup/dataWindow'
import { fetchLandCoverYears } from '@/composables/setup/useLandCoverAPI'
import { fetchWithRetries, RequestError } from '@/composables/utils'

/**
 * How many years back from this one to look for the newest ACS 5-year
 * release. Each comes out about a year after the five years it covers end
 * (the 2020–2024 release in December 2025), so the newest is a year or two
 * back; the search goes further so a late one is still found.
 */
const ACS_LOOKBACK_YEARS = 4

/** Ceiling for each attempt at an ACS lookup, as the game's Census requests */
const ACS_TIMEOUT_MS = 15000

/**
 * A state's name, from its FIPS code, for the check's reasons.
 * @param {string} state - The FIPS code
 * @returns {string} The name, or the code if it is not a known state
 */
function stateName(state) {
  return usStates.find(({ fips }) => fips === state)?.name ?? state
}

/**
 * The newest ACS 5-year release: the newest year whose release the Census
 * API has. It answers 404 for a release that isn't out, as the game's own
 * population requests find (see `fetchRelease` in useCensus.js). The
 * request is the smallest the release answers: the country's name.
 *
 * @param {number} [thisYear] - The year to look back from (for tests)
 * @returns {Promise<number>} The release's year (its five years' last)
 * @throws {RequestError} When the API fails or turns the request down
 * @throws {Error} When no release in the lookback is out, or the API
 *   answers with something other than a table
 */
export async function fetchNewestAcs(thisYear = new Date().getFullYear()) {
  for (let year = thisYear; year >= thisYear - ACS_LOOKBACK_YEARS; year--) {
    const url =
      `https://api.census.gov/data/${year}/acs/acs5?get=NAME&for=us:1` +
      `&key=${import.meta.env.VITE_QWI_KEY}`
    const response = await fetchWithRetries(url, { timeoutMs: ACS_TIMEOUT_MS })
    if (response.status === 404) continue
    if (!response.ok) {
      throw new RequestError(`ACS release lookup failed: ${response.status}`, response.status)
    }
    // A refused key is sent on to a web page rather than answered with an
    // error, which would otherwise pass for the release being out
    let table
    try {
      table = await response.json()
    } catch {
      table = null
    }
    if (!Array.isArray(table)) {
      throw new Error(`The ACS ${year} lookup didn't answer with a table`)
    }
    return year
  }
  throw new Error(`No ACS 5-year release from the last ${ACS_LOOKBACK_YEARS + 1} years is out`)
}

/**
 * The newest data from every source, for the boards' states (see the
 * module's notes). One request a state for the jobs data, a few for the
 * population and one for the land cover, so the check is quick and light.
 *
 * @param {Array<string>} states - The FIPS codes of every state on a board
 * @returns {Promise<{qwi: Object<string, number>, acs: number, landCover: Array<number>}>}
 *   Each state's newest full year of jobs data, by FIPS code; the newest
 *   population release; and every land cover year, earliest first
 * @throws {Error} When any of the lookups fails: the check can't say what's
 *   new without all of them
 */
export async function fetchSources(states) {
  const qwi = {}
  for (const state of [...new Set(states)].sort()) {
    qwi[state] = (await fetchDataWindow(state)).end
  }
  const acs = await fetchNewestAcs()
  const landCover = [...(await fetchLandCoverYears())].sort((a, b) => a - b)
  return { qwi, acs, landCover }
}

/**
 * What differs between the data the boards were built from and the newest,
 * in words, for the check's log and the refresh's issue.
 *
 * @param {Object} previous - The sources recorded at the last refresh (see
 *   `fetchSources`)
 * @param {Object} current - The newest sources
 * @returns {Array<string>} Each difference; empty if none
 */
export function sourceChanges(previous, current) {
  const changes = []
  Object.entries(current.qwi).forEach(([state, year]) => {
    const was = previous.qwi?.[state]
    if (was === year) return
    changes.push(
      was == null
        ? `QWI: ${stateName(state)} wasn't on the boards before (its newest full year is ${year})`
        : `QWI: ${stateName(state)}'s newest full year is ${year} (was ${was})`
    )
  })
  if (previous.acs !== current.acs) {
    changes.push(`ACS 5-year: the newest release is ${current.acs} (was ${previous.acs})`)
  }
  const had = new Set(previous.landCover ?? [])
  const has = new Set(current.landCover)
  const added = current.landCover.filter((year) => !had.has(year))
  const dropped = [...had].filter((year) => !has.has(year))
  if (added.length > 0) changes.push(`Annual NLCD: now has ${added.join(', ')}`)
  if (dropped.length > 0) changes.push(`Annual NLCD: no longer has ${dropped.join(', ')}`)
  return changes
}

/**
 * Whether the boards need rebuilding, and why: some board isn't built at
 * this build version yet, or the newest data differs from what the last
 * refresh recorded, or no refresh has recorded it yet (boards built by
 * hand, or a refresh that didn't finish).
 *
 * @param {Object} options
 * @param {Object} options.manifest - The manifest of the build version the
 *   code is at (see main.mjs)
 * @param {Array<{key: string, name: string}>} options.boards - Every board
 * @param {Object} options.sources - The newest sources (see `fetchSources`)
 * @param {number} options.buildVersion - The build version, for the reasons
 * @returns {{needed: boolean, reasons: Array<string>}} Whether to rebuild,
 *   and why
 */
export function refreshCheck({ manifest, boards, sources, buildVersion }) {
  const unbuilt = boards.filter(({ key }) => !manifest.boards?.[key])
  if (unbuilt.length === boards.length) {
    return { needed: true, reasons: [`No boards are built at build version ${buildVersion} yet`] }
  }
  const reasons = []
  if (unbuilt.length > 0) {
    reasons.push(`Not built yet: ${unbuilt.map(({ name }) => name).join(', ')}`)
  }
  if (manifest.sources) {
    reasons.push(...sourceChanges(manifest.sources, sources))
  } else {
    reasons.push("Which data the boards were built from isn't recorded yet")
  }
  return { needed: reasons.length > 0, reasons }
}
