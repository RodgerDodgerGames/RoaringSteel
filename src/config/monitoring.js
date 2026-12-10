/**
 * Monitoring Settings (monitoring.js)
 *
 * Where the deployed game reports its errors (Sentry; see
 * composables/errorReports.js) and counts its visits (Cloudflare Web
 * Analytics; see composables/webAnalytics.js), and which sites count as
 * deployed.
 *
 * The game tells which site it is on from the page's hostname as it loads,
 * not from how it was built: the same code is built for both sites (see
 * "Deploying" in README.md). Anywhere else (the dev server, `vite preview`,
 * `wrangler dev` on localhost) it reports nothing.
 *
 * @module config/monitoring
 */

/**
 * The deployed sites, by hostname, each with the name its error reports are
 * filed under in Sentry, so the preview's never mix with the public site's.
 */
export const SITE_ENVIRONMENTS = Object.freeze({
  'roaringsteel.com': 'production',
  'dev.roaringsteel.com': 'preview'
})

/**
 * Where Sentry takes the game's error reports: the roaring-steel project's
 * address. Not a secret: every page that reports errors has to carry it, and
 * it can only send reports, never read them.
 */
export const SENTRY_DSN =
  'https://a70584300e08d5e844816a8ab7089870@o4512578072215552.ingest.us.sentry.io/4512578098757632'

/**
 * The site's Cloudflare Web Analytics token, which the visit counter sends
 * with each visit (see composables/webAnalytics.js). Not a secret, for the
 * same reason as the DSN: it can only count visits, never read the counts.
 */
export const WEB_ANALYTICS_TOKEN = '58049f0dca9b44d1a3e8f2a7ba5006dc'

/** Where Cloudflare's visit counter is loaded from */
export const WEB_ANALYTICS_BEACON = 'https://static.cloudflareinsights.com/beacon.min.js'
