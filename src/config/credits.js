/**
 * Credits (credits.js)
 *
 * Everything the game is built on that someone else made: the maps, the
 * terrain and census data, the art and type, and the main libraries. The
 * About dialog lists all of it. Several of these licenses ask for a credit
 * (Esri's map tiles, the icons, the terrain data, the Census Bureau's API);
 * the rest are credited because they deserve it.
 *
 * Kept here, not in the dialog, so adding a source means adding a line of
 * data rather than editing markup.
 *
 * @module config/credits
 */

/** The board game this is a version of */
export const BOARD_GAME_URL = 'https://boardgamegeek.com/boardgame/168/empire-builder'

/** Where the game's code lives */
export const REPOSITORY_URL = 'https://github.com/RodgerDodgerGames/RoaringSteel'

/**
 * The notice the Census Bureau's terms ask every app using its API to show,
 * word for word.
 */
export const CENSUS_NOTICE =
  'This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.'

/**
 * The credits, in groups. Each credit names who made it, links to them, and
 * says what the game uses it for. Where a license asks for particular
 * wording, the `note` is that wording.
 */
export const CREDIT_GROUPS = [
  {
    title: 'Maps',
    credits: [
      {
        name: 'Esri World Imagery',
        url: 'https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9',
        note: 'Satellite imagery. Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community.'
      },
      {
        name: 'Esri World Hillshade',
        url: 'https://www.arcgis.com/home/item.html?id=1b243539f4514b6ba35e7d995890db1d',
        note:
          'Hillshade. Sources: Esri, Vantor, Airbus DS, USGS, NGA, NASA, CGIAR, N Robinson, ' +
          'NCEAS, NLS, OS, NMA, Geodatastyrelsen, Rijkswaterstaat, GSA, Geoland, FEMA, ' +
          'Intermap, and the GIS user community.'
      }
    ]
  },
  {
    title: 'Terrain',
    credits: [
      {
        name: 'Terrain Tiles (Mapzen), on AWS Open Data',
        url: 'https://registry.opendata.aws/terrain-tiles/',
        note:
          'Elevation. United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain ' +
          'data courtesy of the U.S. Geological Survey. Global ETOPO1 terrain data U.S. National ' +
          'Oceanic and Atmospheric Administration.'
      },
      {
        name: 'Annual National Land Cover Database (Annual NLCD)',
        url: 'https://www.mrlc.gov/data/project/annual-nlcd',
        note: 'Land cover, from the U.S. Geological Survey and the MRLC Consortium'
      },
      {
        name: 'Natural Earth',
        url: 'https://www.naturalearthdata.com/',
        note:
          'Rivers, lakes, sea and bays. Made with Natural Earth. Free vector and raster map ' +
          'data @ naturalearthdata.com.'
      }
    ]
  },
  {
    title: 'Towns and industries',
    credits: [
      {
        name: 'U.S. Census Bureau',
        url: 'https://www.census.gov/data/developers.html',
        note:
          'Metro area populations (American Community Survey), jobs by industry (Quarterly ' +
          'Workforce Indicators), metro area locations (TIGERweb), and state outlines'
      },
      {
        name: 'U.S. Geological Survey',
        url: 'https://www.usgs.gov/tools/geographic-names-information-system-gnis',
        note: 'Town locations (Geographic Names Information System)'
      }
    ]
  },
  {
    title: 'Art and type',
    credits: [
      {
        name: 'game-icons.net',
        url: 'https://game-icons.net',
        note: 'Commodity icons (CC BY 3.0); each icon’s author is listed in the source'
      },
      {
        name: 'Google Fonts',
        url: 'https://fonts.google.com/',
        note: 'The Rye, Oswald, Averia Serif Libre, Barlow Semi Condensed and Libre Baskerville typefaces'
      },
      {
        name: '1001 Fonts',
        url: 'https://www.1001fonts.com/',
        note: 'The Eutemia I and Saddlebag typefaces'
      },
      { name: 'Font Awesome', url: 'https://fontawesome.com/', note: 'Interface icons' }
    ]
  },
  {
    title: 'Built with',
    credits: [
      { name: 'Vue', url: 'https://vuejs.org/', note: 'Interface' },
      { name: 'Pinia', url: 'https://pinia.vuejs.org/', note: 'Game state' },
      { name: 'Leaflet', url: 'https://leafletjs.com/', note: 'Maps' },
      { name: 'Turf.js', url: 'https://turfjs.org/', note: 'Geography' },
      { name: 'Bulma', url: 'https://bulma.io/', note: 'Styles' }
    ]
  }
]
