/**
 * Settings for the game map's two views (see composables/map/mapViews.js).
 */
export const mapViewConfig = {
  /**
   * How many pixels across a grid cell is at the Build view's closest zoom,
   * at most. Zoom comes in whole levels, each doubling a cell's size, so the
   * closest zoom is the closest whole level at which a cell is no bigger
   * than this: between half this and this many pixels. Rounding down rather
   * than to the nearest keeps more of the board, and so more of the towns
   * near the one being built from, on screen.
   */
  buildCellPixels: 25,
  /**
   * How many zoom levels out from its closest the Build view may go. At one,
   * the Build view has two zooms, the further showing cells half as wide.
   * The whole region is seen in the Plan view.
   */
  buildZoomSteps: 1,
  /**
   * How far past the edge of the region the Build view may pan, as a share of
   * the region's height and width. Enough to bring towns on the border away
   * from the edge of the screen, not enough to get lost.
   */
  panMargin: 0.1,
  /** Clear space kept around the region in the Plan view, in px */
  planPadding: 16
}

/**
 * The map's background (see composables/map/basemap.js): one Mapbox map
 * style, made in Mapbox Studio, of satellite imagery with a hillshade laid
 * over it so mountains, ridges and valleys stand out. Mapbox's place names,
 * roads and borders are switched off in the style: the game draws its own
 * towns, water and region edge, and modern highways would only clutter a
 * railroad map.
 *
 * Mapbox draws the style into image tiles (its Static Tiles API), which
 * Leaflet shows like any other tile layer. To change how the map looks,
 * edit the style in Mapbox Studio and publish it: the game picks up the
 * published style with no change here.
 */
export const basemapConfig = {
  /**
   * The closest zoom the style is drawn to, and so the closest the map
   * zooms to in either view (see mapViews.js and useMapView.js)
   */
  maxZoom: 18,

  /**
   * The style's tiles, in Leaflet's URL form. The tiles are 512px, twice
   * the usual 256px, so each covers the area of four ordinary tiles: the
   * layer asks for them one zoom out (zoomOffset -1 in basemap.js), which
   * takes a quarter as many requests for the same screen. Mapbox bills by
   * the request, so that matters. {r} becomes "@2x" on high-density screens,
   * for sharper tiles at the same count.
   */
  tilesUrl:
    'https://api.mapbox.com/styles/v1/rumski20/cmxdnlv8m001501s88bwz1bao/tiles/512/{z}/{x}/{y}{r}?access_token={accessToken}',

  /**
   * Mapbox's public access token. It ships in the page by design; what
   * keeps others from spending it is the list of sites it is restricted to,
   * set on the token in the Mapbox account.
   */
  accessToken: import.meta.env.VITE_MAPBOX_TOKEN,

  /**
   * The credit line Mapbox's terms ask for on the map, with its logo (see
   * basemap.js): Mapbox and OpenStreetMap, a link for reporting mistakes in
   * the map, and Maxar, whose imagery the satellite styles use.
   */
  attribution:
    '<a href="https://www.mapbox.com/about/maps" target="_blank" rel="noopener">© Mapbox</a> ' +
    '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a> ' +
    '<a href="https://www.maxar.com/" target="_blank" rel="noopener">© Maxar</a> ' +
    '<a href="https://apps.mapbox.com/feedback/" target="_blank" rel="noopener"><strong>Improve this map</strong></a>'
}

/**
 * How the board's water is drawn (see composables/map/waterLayer.js): the
 * lakes, sea and rivers track has to bridge, and their names.
 */
export const waterStyleConfig = {
  /**
   * How thick a river is drawn, in px, by Natural Earth's rank for it
   * (`rank`, its `scalerank`: lower is more important — the Rio Grande is 4,
   * the Minnesota River 7). The first class whose `maxRank` the river's rank
   * is within sets its weight. Only rivers up to rank 7 are in the water
   * data at all (see scripts/waterFilters.mjs), so two classes are enough:
   * the great rivers (the Mississippi, the Rio Grande and the Southwest's
   * Colorado are 5 or better) thick, the rest thin. Every river costs the
   * same to cross whatever its weight.
   */
  riverWeights: [
    { maxRank: 5, weight: 4 },
    { maxRank: Infinity, weight: 2.5 }
  ],

  /**
   * When a name is shown. Natural Earth gives each river, lake and bay the
   * web-map zoom from which its name is worth showing (`label`, its
   * `min_label`); a name shows once the map is zoomed in at least that far,
   * plus this many levels. Raise it to show fewer names at each zoom, lower
   * it to show more.
   */
  labelZoomOffset: 0
}

/**
 * How bridges are drawn on finished track (see composables/map/bridges.js
 * and BRIDGE_DECK_STYLE in trackStyles.js).
 */
export const bridgeStyleConfig = {
  /**
   * How long a river bridge is drawn, in grid cells. A river is a line, so
   * track crosses it at a single point; the bridge is drawn this long,
   * centered on the crossing, so it can be seen. (What it costs does not
   * change: a river crossing is one price however it is drawn.)
   */
  riverBridgeCells: 2
}
