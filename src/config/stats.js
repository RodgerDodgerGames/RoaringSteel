/**
 * Game stats settings (stats.js)
 *
 * The names the anonymous game stats give each thing that can make a new
 * game's setup fail (see composables/gameStats.js). The towns and grid
 * stores record one of these beside each setup error, so the stats can say
 * which data source let setup down, without sending the error's wording.
 *
 * @module config/stats
 */

export const SETUP_SOURCES = Object.freeze({
  /** The Census Bureau: jobs (QWI), population, or town places (TIGERweb) */
  census: 'census',
  /** The game's own map of rivers and lakes, from this site */
  water: 'water',
  /** The elevation tiles, from AWS */
  elevation: 'elevation',
  /** The USGS land cover server (NLCD) */
  landCover: 'landCover',
  /** Elevation and land cover both came back, but no cell had what it needs */
  terrain: 'terrain',
  /** The board itself: too small for a grid, or none of its towns on it */
  board: 'board',
  /** A prebuilt board's file, missing what it should have held */
  prebuilt: 'prebuilt',
  /** Anything else, such as a fault in the game's own code */
  other: 'other'
})
