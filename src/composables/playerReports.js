/**
 * Player reports (playerReports.js)
 *
 * Puts together and sends what the feedback form (FeedbackDialog.vue)
 * collects: the kind of report, the player's message, an email to reply to
 * if they give one, and for a bug, their game if they attach it. The game
 * fills in its version, the browser and the board. The site's Worker files
 * it as an issue in the game's public GitHub repo (see worker/reports.js).
 *
 * An attached game is the whole save, grid and all, as Save to File writes
 * it, gzipped: 1 to 1.5 MB rather than 2 to 3.5. The Worker keeps it in a
 * private bucket under the issue's number, for `npm run report-game`.
 *
 * Unlike the game stats, reports are sent from every build: on the dev
 * server there is no Worker, so sending fails and the form says so; under
 * `wrangler dev` it works, given the test Turnstile secret (see
 * TEST_TURNSTILE_SITE_KEY in config/reports.js).
 *
 * @module composables/playerReports
 */

import { version } from '../../package.json'
import { useGameStore } from '@/stores/game'
import { useGridStore } from '@/stores/grid'
import { useGamePersistence } from '@/composables/useGamePersistence'
import { REPORT_PATH, TEST_TURNSTILE_SITE_KEY, TURNSTILE_SITE_KEY } from '@/config/reports'

/**
 * The version the report says it came from: the release this build is
 * (version and commit, as Sentry has it; see vite.config.js), or the
 * version alone where there's no release name, as in tests.
 */
const release = import.meta.env.VITE_RELEASE ?? version

/**
 * What the player is told when a report isn't filed, by the Worker's
 * answer (see handleReport in worker/reports.js)
 */
export const FAILURE_MESSAGES = Object.freeze({
  turnstile: "We couldn't confirm you're a person. Please try the check again.",
  'too-many': "You've sent several reports this hour. Please try again later.",
  'too-big': 'Your game is too big to attach. Please send the report without it.',
  'bad-report': "Something in the report wasn't accepted. Please check it and try again.",
  'not-set-up': "Reports can't be sent from this site yet.",
  github: "GitHub didn't take the report. Please try again in a few minutes."
})

/** What the player is told when the report couldn't be sent at all */
export const OFFLINE_MESSAGE =
  "The report couldn't be sent. Please check your connection and try again."

/**
 * The Turnstile widget to show on a site: Cloudflare's always-passing test
 * widget on localhost, the game's own everywhere else.
 * @param {string} hostname - The page's hostname
 * @returns {string} The widget's site key
 */
export function turnstileSiteKey(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1'
    ? TEST_TURNSTILE_SITE_KEY
    : TURNSTILE_SITE_KEY
}

/**
 * What came of sending a report, from the Worker's answer.
 * @param {number} status - The answer's HTTP status
 * @param {Object|null} body - The answer's JSON, if it had any
 * @returns {{filed: boolean, number?: number, url?: string, message?: string}}
 *   Filed, with the issue's number and address if it got one (a report
 *   held past the day's cap gets none); or not, with what to tell the player
 */
export function reportOutcome(status, body) {
  if (status === 201 && Number.isInteger(body?.number)) {
    return { filed: true, number: body.number, url: body.url }
  }
  if (status === 202) return { filed: true }
  const message = Object.hasOwn(FAILURE_MESSAGES, body?.error ?? '')
    ? FAILURE_MESSAGES[body.error]
    : OFFLINE_MESSAGE
  return { filed: false, message }
}

/**
 * Gzips some text, as the browser can do itself.
 * @param {string} text - The text
 * @returns {Promise<Blob>} The gzipped bytes
 */
export function gzipText(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Response(stream).blob()
}

/**
 * @returns {{canAttachGame: Function, sendReport: Function}}
 */
export function usePlayerReports() {
  const gameStore = useGameStore()
  const gridStore = useGridStore()
  const { serializeGameState } = useGamePersistence()

  /**
   * Whether there's a game to attach: one in play, with its grid.
   * @returns {boolean}
   */
  function canAttachGame() {
    return Boolean(gameStore.region && gridStore.grid)
  }

  /**
   * Sends a report.
   * @param {Object} report
   * @param {string} report.kind - 'bug', 'idea' or 'other'
   * @param {string} report.message - What the player wrote
   * @param {string} report.email - Where to reply, or ''
   * @param {boolean} report.attachGame - Whether to send the game in play
   *   (only with a bug, and only if there is one)
   * @param {string} report.turnstileToken - The Turnstile check's result
   * @returns {Promise<Object>} What came of it (see `reportOutcome`)
   */
  async function sendReport({ kind, message, email, attachGame, turnstileToken }) {
    const form = new FormData()
    form.append('kind', kind)
    form.append('message', message)
    form.append('email', email)
    form.append('version', release)
    form.append('browser', navigator.userAgent)
    form.append('board', gameStore.region?.properties?.NAME ?? '')
    form.append('turnstile', turnstileToken)
    try {
      if (kind === 'bug' && attachGame && canAttachGame()) {
        const save = JSON.stringify(serializeGameState('Player report', { withGrid: true }))
        form.append('save', await gzipText(save), 'save.json.gz')
      }
      const response = await fetch(REPORT_PATH, { method: 'POST', body: form })
      const body = await response.json().catch(() => null)
      return reportOutcome(response.status, body)
    } catch (e) {
      console.warn('Could not send a player report:', e)
      return reportOutcome(0, null)
    }
  }

  return { canAttachGame, sendReport }
}
