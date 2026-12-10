/**
 * Error Reports (errorReports.js)
 *
 * Sends the deployed game's errors to Sentry, so a fault a player meets is
 * seen without their having to report it. Two kinds of report:
 * - Errors nothing caught: anything thrown in a component, a store or an
 *   event handler, and promises that fail with no one waiting. Sentry's SDK
 *   finds these itself once started.
 * - Problems the game catches and plays on through, which would otherwise
 *   go unseen: a new game's setup failing (with the data source to blame,
 *   as the game stats record it; see gameStats.js), and the map's background
 *   tiles failing to load (see basemap.js).
 *
 * What a report holds: the error and where in the code it happened (Sentry
 * reads the uploaded source maps to show the original code; see
 * vite.config.js), the browser, the page's address, and a trail of the clicks
 * and requests before it. Nothing about the player: no names, no saved games,
 * and no IP address (the Sentry project is set not to store them; see
 * README.md). For the same reason some of Sentry's usual extras are left out
 * or cut down (see LEFT_OUT and plainClicks):
 * - Components' props, which hold player names and whole games.
 * - Console messages in the trail, as some name the player they are about.
 * - What the trail says of each click: Sentry writes down the clicked
 *   element and those around it with their labels and tooltips, and many of
 *   the game's buttons name a player there ("Alice (their turn)"). Only
 *   their tags and classes are kept.
 * - A session sent on every page load, error or not: reports go only when
 *   something goes wrong.
 * - The browser's language and time zone.

 * Only the production build on one of the deployed sites reports (see
 * config/monitoring.js). Everywhere else every call here does nothing:
 * Sentry ignores reports until it is started.
 *
 * @module composables/errorReports
 */

import * as Sentry from '@sentry/vue'
import { version } from '../../package.json'
import { SENTRY_DSN, SITE_ENVIRONMENTS } from '@/config/monitoring'
import { SETUP_SOURCES } from '@/config/stats'
import { boardKey } from '@/composables/setup/boards'

/**
 * Sentry's usual integrations (its add-ons, each collecting one kind of
 * thing) that are left out, by name: see the top of this file.
 * - Console: console messages in the trail
 * - BrowserSession: a session sent on every page load
 * - CultureContext: the browser's language and time zone
 */
export const LEFT_OUT = Object.freeze(['Console', 'BrowserSession', 'CultureContext'])

/** How many elements of a click's trail are named: the clicked one and up to four around it, as Sentry does */
const TRAIL_DEPTH = 5

/**
 * Names an element by its tag and classes alone, with those it sits in, as
 * `div.dock > button.button.is-small`. Unlike Sentry's own naming, no
 * attribute is written down: labels and tooltips can name a player.
 * @param {Element} element - The element clicked or typed in
 * @returns {string} Its name, outermost element first
 */
export function plainSelector(element) {
  const parts = []
  for (let node = element; node && parts.length < TRAIL_DEPTH; node = node.parentElement) {
    parts.unshift([node.tagName.toLowerCase(), ...node.classList].join('.'))
  }
  return parts.join(' > ')
}

/**
 * Rewrites the trail's clicks and keypresses (Sentry's `ui.` breadcrumbs)
 * to name their element with plainSelector, dropping whatever else Sentry
 * noted about it. One whose element can't be found is dropped. Every other
 * step in the trail is kept as it is.
 * @param {Object} breadcrumb - The step Sentry is about to add to the trail
 * @param {Object} [hint] - What it was made from: for a click, the DOM event
 * @returns {Object|null} The step to add, or null to add none
 */
export function plainClicks(breadcrumb, hint) {
  if (!breadcrumb.category?.startsWith('ui.')) return breadcrumb
  const target = hint?.event?.target
  if (!(target instanceof Element)) return null
  const plain = { ...breadcrumb, message: plainSelector(target) }
  delete plain.data
  return plain
}

/**
 * The release name a report is filed under: the game's version and the
 * commit it was built from, as `0.7.0+ed7af95`, so each deploy is told
 * apart (see vite.config.js). Just the version, outside CI's builds.
 */
const release = import.meta.env.VITE_RELEASE ?? version

/**
 * Which deployed site a hostname is, by the name its reports are filed
 * under in Sentry.
 * @param {string} hostname - The page's hostname
 * @returns {string|null} 'production' or 'preview', or null for anywhere
 *   that isn't a deployed site
 */
export function siteEnvironment(hostname) {
  return Object.hasOwn(SITE_ENVIRONMENTS, hostname) ? SITE_ENVIRONMENTS[hostname] : null
}

/**
 * Starts Sentry, if this is the production build on a deployed site.
 * Called once, as the game starts (see main.js), so errors from its very
 * first moments are caught too.
 * @param {Object} app - The Vue app, newly made: Sentry hooks into its error
 *   handler to catch what the components throw
 * @param {string} [hostname] - The page's hostname
 * @returns {boolean} Whether Sentry was started
 */
export function startErrorReports(app, hostname = location.hostname) {
  if (!import.meta.env.PROD) return false
  const environment = siteEnvironment(hostname)
  if (!environment) return false

  Sentry.init({
    app,
    dsn: SENTRY_DSN,
    environment,
    // So a report says which deploy it came from
    release,
    // No IP address, cookies or user details on any report
    sendDefaultPii: false,
    // No props: see the top of this file
    attachProps: false,
    // Sentry's usual set, less LEFT_OUT: see the top of this file
    integrations: (defaults) =>
      defaults.filter((integration) => !LEFT_OUT.includes(integration.name)),
    beforeBreadcrumb: plainClicks
  })
  return true
}

/**
 * Reports a new game's setup failing: the game shows the player the error
 * and offers a retry, so nothing else would tell us. Called alongside the
 * game stats' report of the same failure (see App.vue).
 *
 * Reports are grouped in Sentry by the data source to blame, not by the
 * message, which can carry counts that differ every time.
 *
 * @param {string} message - The error the player was shown
 * @param {string|null} source - The data source to blame, one of
 *   SETUP_SOURCES (see config/stats.js); null counts as `other`
 * @param {Object} region - The board being set up (GeoJSON; see boards.js)
 * @param {boolean} prebuilt - Whether it was prebuilt
 */
export function reportSetupFailure(message, source, region, prebuilt) {
  const blamed = source ?? SETUP_SOURCES.other
  Sentry.captureMessage(`Setup failed: ${message}`, {
    level: 'warning',
    fingerprint: ['setup-failed', blamed],
    tags: { source: blamed, board: boardKey(region), prebuilt: String(prebuilt) }
  })
}

/**
 * Reports the map's background tiles failing to load. The board plays on
 * over a plain background (see basemap.js), so nothing else would tell us
 * that the tiles' service is down or has stopped taking our token.
 * @param {string} service - Whose tiles failed, as 'mapbox'
 */
export function reportTilesFailed(service) {
  Sentry.captureMessage('Map tiles failed to load', {
    level: 'warning',
    fingerprint: ['tiles-failed', service],
    tags: { service }
  })
}
