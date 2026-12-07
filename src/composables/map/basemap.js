/**
 * The Map's Background (basemap.js)
 *
 * Puts the aerial imagery and its hillshade under the game map: one Mapbox
 * map style, drawn by Mapbox into image tiles (see basemapConfig in
 * config/map.js for the style and why its tiles are 512px).
 *
 * Mapbox's terms ask for two things on the map while its tiles show, and
 * this adds both in the bottom-right corner, beside the Credits link:
 * - its logo, unaltered (any corner will do; the bottom-left one is the
 *   Legend's)
 * - its credit line, which Leaflet's own credit control shows
 *
 * There is no backup map. If Mapbox can't be reached, or the build has no
 * Mapbox token, the board shows on the plain background under the tiles
 * and the game plays on.
 *
 * @module composables/map/basemap
 */

import L from 'leaflet'
import { basemapConfig } from '@/config/map'
import mapboxLogoUrl from '@/assets/images/mapbox-logo.svg'

/**
 * Mapbox's logo as a Leaflet control: a link to Mapbox showing the logo
 * image. Leaflet's controls are its way of pinning something to a corner of
 * the map, above the panes, out of the way of panning and zooming.
 */
const MapboxLogo = L.Control.extend({
  onAdd() {
    const link = L.DomUtil.create('a', 'mapbox-logo')
    link.href = 'https://www.mapbox.com/'
    link.target = '_blank'
    link.rel = 'noopener'
    link.setAttribute('aria-label', 'Mapbox')
    const image = L.DomUtil.create('img', '', link)
    image.src = mapboxLogoUrl
    image.alt = 'Mapbox'
    return link
  }
})

/**
 * A tile layer whose tiles each overlap their neighbors by a pixel, so no
 * seam shows between them.
 *
 * The Plan view fits the board to the screen, which leaves the map between
 * whole zooms (6.6, say), and there Leaflet scales every tile to a size
 * that isn't a whole number of pixels. Where two tiles meet on a fraction
 * of a pixel, the browser blurs both edges, and the map's light gray
 * background shows through as a hairline: a faint grid across the board.
 *
 * Leaflet's own fix (a CSS rule giving tiles "plus-lighter" blending, which
 * adds the two blurred edges together) only narrows the line. Here each
 * tile is drawn one pixel larger than its place instead, so the next tile
 * covers the blurred edge, and blends normally: with Leaflet's adding
 * blend, the overlapping pixel would add up to a bright line of its own.
 */
const SeamlessTileLayer = L.TileLayer.extend({
  _initTile(tile) {
    L.TileLayer.prototype._initTile.call(this, tile)
    const size = this.getTileSize()
    tile.style.width = `${size.x + 1}px`
    tile.style.height = `${size.y + 1}px`
    tile.style.mixBlendMode = 'normal'
  }
})

/**
 * Puts the background on the game map, with Mapbox's logo and credit line.
 * @param {L.Map} map - The game map, newly made
 */
export function addBasemap(map) {
  const { tilesUrl, accessToken, maxZoom, attribution } = basemapConfig

  // No token (VITE_MAPBOX_TOKEN missing from the build's .env): no tiles,
  // and so no Mapbox logo or credit line either. Leaflet would throw on the
  // first tile it asked for with no token to fill in, and that throw would
  // stop the rest of the map (towns, water, track) from being set up.
  if (!accessToken) {
    console.warn('No Mapbox token (VITE_MAPBOX_TOKEN): the map has no background.')
    return
  }

  new SeamlessTileLayer(tilesUrl, {
    accessToken,
    // 512px tiles, asked for one zoom out (see basemapConfig.tilesUrl). Zoom
    // 0 would then ask for zoom -1, which doesn't exist; the game never
    // zooms out that far anyway.
    tileSize: 512,
    zoomOffset: -1,
    minZoom: 1,
    maxZoom
  }).addTo(map)

  // Leaflet stacks a bottom corner's controls upward, each new one above the
  // last: the credit line goes in first, along the bottom, the logo above it
  L.control.attribution({ prefix: false }).addAttribution(attribution).addTo(map)
  new MapboxLogo({ position: 'bottomright' }).addTo(map)
}
