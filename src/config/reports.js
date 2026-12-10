/**
 * Player reports settings (reports.js)
 *
 * What the feedback form (FeedbackDialog.vue, composables/playerReports.js)
 * needs to know: where it sends reports, its Turnstile keys, and the rules
 * it checks a report by, which the site's Worker imports from here too
 * (worker/reports.js). Plain values only, so the Worker can take them
 * without the game's code.
 *
 * Turnstile is Cloudflare's check that the sender is a person, free and
 * without puzzles for most players. The form shows its widget; the Worker
 * asks Cloudflare to confirm the result with the widget's secret key (see
 * worker/reports.js).
 *
 * @module config/reports
 */

/** Where the form sends reports: the site's own Worker (see worker/reports.js) */
export const REPORT_PATH = '/api/report'

/**
 * The game's Turnstile widget, which runs on roaringsteel.com and
 * dev.roaringsteel.com. Not a secret: every page with the widget carries it,
 * and it can only start a check, never confirm one.
 */
export const TURNSTILE_SITE_KEY = 'TURNSTILE_SITE_KEY_PENDING'

/**
 * Cloudflare's test widget, which always passes, used on localhost (the dev
 * server and `wrangler dev`). The Worker then needs Cloudflare's matching
 * test secret, `1x0000000000000000000000000000000AA`, as a line
 * `TURNSTILE_SECRET=...` in .dev.vars, which isn't committed.
 */
export const TEST_TURNSTILE_SITE_KEY = '1x00000000000000000000AA'

/**
 * The longest message taken, in characters. The form stops there, and the
 * Worker, which reads it from here too, refuses longer.
 */
export const MAX_MESSAGE_CHARS = 5000

/**
 * An email address, loosely: something@somewhere.something. The form
 * checks it before sending, and the Worker, which reads it from here too,
 * refuses a report whose email doesn't match.
 */
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The kinds of report, in the order the form offers them */
export const REPORT_KINDS = Object.freeze([
  { kind: 'bug', label: 'Bug' },
  { kind: 'idea', label: 'Idea' },
  { kind: 'other', label: 'Other' }
])
