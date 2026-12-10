/**
 * Visitor Counts (webAnalytics.js)
 *
 * Counts visits to the public site with Cloudflare Web Analytics: how many
 * people come, from which countries and sites, and on which browsers. It
 * sets no cookies and stores nothing in the browser, so no one is followed
 * from one visit to the next and no cookie banner is needed.
 *
 * Only the production build on the public site, roaringsteel.com, counts:
 * the preview site is for testing, and its visits would only muddy the
 * numbers (see config/monitoring.js).
 *
 * @module composables/webAnalytics
 */

import { siteEnvironment } from '@/composables/errorReports'
import { WEB_ANALYTICS_BEACON, WEB_ANALYTICS_TOKEN } from '@/config/monitoring'

/**
 * Loads Cloudflare's visit counter, if this is the production build on the
 * public site: the script tag from the site's Web Analytics page, added
 * here rather than in index.html so the preview site, built from the same
 * code, leaves it out. Called once, as the game starts (see main.js).
 * @param {string} [hostname] - The page's hostname
 * @returns {boolean} Whether the counter was loaded
 */
export function startWebAnalytics(hostname = location.hostname) {
  if (!import.meta.env.PROD || siteEnvironment(hostname) !== 'production') return false

  const script = document.createElement('script')
  script.type = 'module'
  script.src = WEB_ANALYTICS_BEACON
  script.dataset.cfBeacon = JSON.stringify({ token: WEB_ANALYTICS_TOKEN })
  document.head.appendChild(script)
  return true
}
