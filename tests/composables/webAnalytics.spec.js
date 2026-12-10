/**
 * Visitor Count Tests (webAnalytics.js)
 *
 * Cloudflare's visit counter must load only in the production build on the
 * public site: the preview serves the very same build, and its visits, and
 * every local run's, must not be counted.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { startWebAnalytics } from '@/composables/webAnalytics'
import { WEB_ANALYTICS_BEACON, WEB_ANALYTICS_TOKEN } from '@/config/monitoring'

/**
 * The script tags the game added to the page's head. They are caught on
 * the way in rather than added: the test browser refuses to load scripts
 * from other sites, and says so loudly.
 */
let added

beforeEach(() => {
  added = []
  vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
    added.push(node)
    return node
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

/** The counter's script tags among them */
const beacons = () =>
  added.filter((node) => node.tagName === 'SCRIPT' && node.src === WEB_ANALYTICS_BEACON)

describe('startWebAnalytics', () => {
  it('loads the counter, with the site token, on the public site', () => {
    vi.stubEnv('PROD', true)

    expect(startWebAnalytics('roaringsteel.com')).toBe(true)

    expect(beacons()).toHaveLength(1)
    expect(beacons()[0].type).toBe('module')
    expect(JSON.parse(beacons()[0].dataset.cfBeacon)).toEqual({ token: WEB_ANALYTICS_TOKEN })
  })

  it('leaves the preview site uncounted', () => {
    vi.stubEnv('PROD', true)
    expect(startWebAnalytics('dev.roaringsteel.com')).toBe(false)
    expect(beacons()).toHaveLength(0)
  })

  it('leaves local runs uncounted', () => {
    vi.stubEnv('PROD', true)
    expect(startWebAnalytics('localhost')).toBe(false)
    vi.stubEnv('PROD', false)
    expect(startWebAnalytics('roaringsteel.com')).toBe(false)
    expect(beacons()).toHaveLength(0)
  })
})
