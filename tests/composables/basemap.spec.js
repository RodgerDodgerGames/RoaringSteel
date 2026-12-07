/**
 * Map Background Tests (basemap.js)
 *
 * The background is Mapbox tiles, which need the token from .env. A build
 * without the token must still give a working game map, just with no
 * background: Leaflet throws when a tile URL's {accessToken} has no value,
 * and a throw there would stop the map from starting at all (no towns, no
 * track). These run against a real Leaflet map, since what is under test
 * is whether the map starts.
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

const { addBasemap } = await import('@/composables/map/basemap')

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
})
