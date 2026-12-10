/**
 * Error Report Tests (errorReports.js)
 *
 * Sentry must start only in the production build on the two deployed sites,
 * filing each site's reports apart, and never with anything about the
 * player: no IP address, no props (which hold names and games), no console
 * messages (some name a player), no labels or tooltips in the click trail
 * (many name a player), and no session sent on every page load. The setup
 * and tile reports must group by cause. Sentry's Vue SDK is mocked: what is
 * under test is what the game asks of it.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const sentry = vi.hoisted(() => ({ init: vi.fn(), captureMessage: vi.fn() }))
vi.mock('@sentry/vue', () => sentry)

const { getDefaultIntegrations } = await vi.importActual('@sentry/vue')
const {
  siteEnvironment,
  startErrorReports,
  plainSelector,
  plainClicks,
  reportSetupFailure,
  reportTilesFailed
} = await import('@/composables/errorReports')
const { version } = await import('../../package.json')

/** Rhode Island, as the boards store gives it */
const rhodeIsland = { type: 'Feature', properties: { STATE: '44', NAME: 'Rhode Island' } }

beforeEach(() => {
  sentry.init.mockClear()
  sentry.captureMessage.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('siteEnvironment', () => {
  it('names the public site and the preview apart', () => {
    expect(siteEnvironment('roaringsteel.com')).toBe('production')
    expect(siteEnvironment('dev.roaringsteel.com')).toBe('preview')
  })

  it('counts nowhere else as a deployed site', () => {
    expect(siteEnvironment('localhost')).toBeNull()
    expect(siteEnvironment('www.roaringsteel.com')).toBeNull()
    expect(siteEnvironment('roaringsteel.com.example.net')).toBeNull()
    // Not fooled by the names every object has
    expect(siteEnvironment('constructor')).toBeNull()
  })
})

describe('startErrorReports', () => {
  const app = {}

  it('does nothing outside the production build', () => {
    vi.stubEnv('PROD', false)
    expect(startErrorReports(app, 'roaringsteel.com')).toBe(false)
    expect(sentry.init).not.toHaveBeenCalled()
  })

  it('does nothing off the deployed sites', () => {
    vi.stubEnv('PROD', true)
    expect(startErrorReports(app, 'localhost')).toBe(false)
    expect(sentry.init).not.toHaveBeenCalled()
  })

  it("starts on the preview site, filed as the preview's", () => {
    vi.stubEnv('PROD', true)
    expect(startErrorReports(app, 'dev.roaringsteel.com')).toBe(true)
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ app, environment: 'preview' })
    )
    // The version, and in CI the commit too
    expect(sentry.init.mock.calls[0][0].release.startsWith(version)).toBe(true)
  })

  it('sends nothing about the player', () => {
    vi.stubEnv('PROD', true)
    startErrorReports(app, 'roaringsteel.com')
    const options = sentry.init.mock.calls[0][0]

    expect(options.environment).toBe('production')
    expect(options.sendDefaultPii).toBe(false)
    expect(options.attachProps).toBe(false)
    expect(options.beforeBreadcrumb).toBe(plainClicks)

    // Sentry's real usual set, so a renamed integration can't slip back in
    const defaults = getDefaultIntegrations({})
    const kept = options.integrations(defaults).map(({ name }) => name)
    expect(kept).toContain('GlobalHandlers')
    expect(kept).toContain('Breadcrumbs')
    expect(kept.filter((name) => /console|session|culture/i.test(name))).toEqual([])
    expect(kept).toHaveLength(defaults.length - 3)
  })
})

describe('the click trail', () => {
  /** A button naming a player, inside the dock */
  function playerButton() {
    const dock = document.createElement('div')
    dock.className = 'dock'
    dock.setAttribute('aria-label', 'Alice')
    const button = document.createElement('button')
    button.className = 'button is-selected'
    button.title = 'Alice (their turn)'
    button.name = 'Alice'
    dock.appendChild(button)
    return button
  }

  it('names elements by tag and class only', () => {
    expect(plainSelector(playerButton())).toBe('div.dock > button.button.is-selected')
  })

  it('names the clicked element and four around it, as Sentry does', () => {
    let element = document.createElement('span')
    const clicked = element
    for (let i = 0; i < 6; i++) {
      const parent = document.createElement('div')
      parent.appendChild(element)
      element = parent
    }
    expect(plainSelector(clicked)).toBe('div > div > div > div > span')
  })

  it("rewrites a click's step, with nothing of Sentry's naming left", () => {
    const button = playerButton()
    const step = plainClicks(
      {
        category: 'ui.click',
        message: 'div.dock[aria-label="Alice"] > button.button[title="Alice (their turn)"]',
        data: { componentName: 'Alice' },
        timestamp: 1
      },
      { event: { target: button } }
    )

    expect(step).toEqual({
      category: 'ui.click',
      message: 'div.dock > button.button.is-selected',
      timestamp: 1
    })
    expect(JSON.stringify(step)).not.toContain('Alice')
  })

  it('drops a click whose element is unknown', () => {
    expect(plainClicks({ category: 'ui.input', message: 'x' }, {})).toBeNull()
  })

  it('keeps every other step as it is', () => {
    const request = { category: 'fetch', data: { url: '/api/stats', status_code: 204 } }
    expect(plainClicks(request, {})).toBe(request)
  })
})

describe('reportSetupFailure', () => {
  it('reports the error shown, grouped by the data source to blame', () => {
    reportSetupFailure('Could not reach the land cover server', 'landCover', rhodeIsland, false)

    expect(sentry.captureMessage).toHaveBeenCalledWith(
      'Setup failed: Could not reach the land cover server',
      {
        level: 'warning',
        fingerprint: ['setup-failed', 'landCover'],
        tags: { source: 'landCover', board: '44', prebuilt: 'false' }
      }
    )
  })

  it('blames `other` when no source is known', () => {
    reportSetupFailure('Something', null, rhodeIsland, true)

    const [, context] = sentry.captureMessage.mock.calls[0]
    expect(context.fingerprint).toEqual(['setup-failed', 'other'])
    expect(context.tags).toMatchObject({ source: 'other', prebuilt: 'true' })
  })
})

describe('reportTilesFailed', () => {
  it('reports the failing service, grouped by it', () => {
    reportTilesFailed('mapbox')

    expect(sentry.captureMessage).toHaveBeenCalledWith('Map tiles failed to load', {
      level: 'warning',
      fingerprint: ['tiles-failed', 'mapbox'],
      tags: { service: 'mapbox' }
    })
  })
})
