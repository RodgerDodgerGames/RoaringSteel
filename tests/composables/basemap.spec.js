/**
 * Map Background Tests (basemap.js)
 *
 * The background is Mapbox tiles, which need the token from .env. A build
 * without the token must still give a working game map, just with no
 * background: Leaflet throws when a tile URL's {accessToken} has no value,
 * and a throw there would stop the map from starting at all (no towns, no
 * track). Tiles that fail to load must be reported once per map, after
 * several (one or two are a flaky connection), and not counted while the
 * player's own network is down. These run against a real Leaflet
 * map, since what is under test is whether the map starts.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import L from 'leaflet'

/** The config basemap.js reads, with a token each test can set or clear */
const config = vi.hoisted(() => ({
  basemapConfig: {
    maxZoom: 18,
    tilesUrl: 'https://tiles.test/{z}/{x}/{y}{r}?access_token={accessToken}',
    accessToken: undefined,
    attribution: 'Test credit'
  }
}))
vi.mock('@/config/map', () => config)

/** The tile failure report, watched rather than sent */
const reports = vi.hoisted(() => ({ reportTilesFailed: vi.fn() }))
vi.mock('@/composables/errorReports', () => reports)

const { addBasemap, TILE_FAILURES_TO_REPORT } = await import('@/composables/map/basemap')

describe('addBasemap', () => {
  let container
  let map

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    map = L.map(container, { attributionControl: false })
  })

  afterEach(() => {
    map.remove()
    container.remove()
    vi.restoreAllMocks()
  })

  /** The tile layers on the map */
  const tileLayers = () => {
    const layers = []
    map.eachLayer((layer) => {
      if (layer instanceof L.TileLayer) layers.push(layer)
    })
    return layers
  }

  it('leaves the background off, and the map working, when there is no token', () => {
    config.basemapConfig.accessToken = undefined
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    addBasemap(map)

    expect(() => map.setView([40, -105], 6)).not.toThrow()
    expect(tileLayers()).toHaveLength(0)
    expect(console.warn).toHaveBeenCalled()
  })

  it('adds the Mapbox tiles when there is a token', () => {
    config.basemapConfig.accessToken = 'pk.test'

    addBasemap(map)
    map.setView([40, -105], 6)

    expect(tileLayers()).toHaveLength(1)
    expect(container.querySelector('.mapbox-logo')).not.toBeNull()
  })

  describe('tiles failing to load', () => {
    beforeEach(() => {
      config.basemapConfig.accessToken = 'pk.test'
      reports.reportTilesFailed.mockClear()
    })

    /** Makes the background's layer say a tile failed */
    const failTile = () => tileLayers()[0].fire('tileerror', { error: new Event('error') })

    /** Makes that many tiles fail */
    const failTiles = (count) => {
      for (let i = 0; i < count; i++) failTile()
    }

    it('reports nothing for a failure or two', () => {
      addBasemap(map)
      failTiles(TILE_FAILURES_TO_REPORT - 1)
      expect(reports.reportTilesFailed).not.toHaveBeenCalled()
    })

    it('reports once, however many more fail', () => {
      addBasemap(map)

      failTiles(TILE_FAILURES_TO_REPORT)
      expect(reports.reportTilesFailed).toHaveBeenCalledTimes(1)
      expect(reports.reportTilesFailed).toHaveBeenCalledWith('mapbox')

      failTiles(TILE_FAILURES_TO_REPORT * 3)
      expect(reports.reportTilesFailed).toHaveBeenCalledTimes(1)
    })

    it("doesn't count failures while offline", () => {
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      addBasemap(map)

      failTiles(TILE_FAILURES_TO_REPORT * 2)
      expect(reports.reportTilesFailed).not.toHaveBeenCalled()

      onLine.mockReturnValue(true)
      failTiles(TILE_FAILURES_TO_REPORT)
      expect(reports.reportTilesFailed).toHaveBeenCalledTimes(1)
    })
  })
})
