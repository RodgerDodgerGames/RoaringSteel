/**
 * Towns Map Composable (useTowns.js)
 *
 * Handles rendering town markers on the Leaflet map.
 * Creates GeoJSON layers from town data with size-based icons,
 * tooltips showing town names, and popups showing industries.
 *
 * Each size of town has its own shape and size of icon (see townIcons.js);
 * whatever its shape, the comments here call a town's icon its dot. The dots are drawn bigger in
 * the Build view than in the Plan view, so every dot, its name and its
 * commodity icons are drawn again on each change of view.
 *
 * In the map's Plan view each town also shows what it produces: its
 * commodity icons fan out over the top of its dot (see commodityIcons.js),
 * as on the printed board. They are hidden in the Build view, so it stays
 * clear for laying track. Clicking a town in the Plan view goes to the Build
 * view over it and opens its popup there, which lists the same icons.
 *
 * The demand lines the player points at or pins on their cards are marked
 * here too (see demandMarks.js): a halo round each destination's dot, and
 * round the commodity's icon at every town producing it. In the Build view
 * those icons are the only ones shown. While a line is pointed at, the rest
 * of the towns are dimmed.
 *
 * When players are picked out in the Plan view (see useSpotlight.js), the
 * towns on their networks are marked as such, and every other town fades.
 *
 * While the train of the person whose turn it is stands in a town where it
 * may load, that town's commodity icons are shown in either view, ringed,
 * and clicking one picks the load up (see the train stop store).
 *
 * In the Plan view the towns' names are laid out so none covers another
 * name, a dot or a commodity icon (see townNames.js): a name that would
 * moves beside or below its dot, and one with nowhere to go is hidden. A
 * hidden name still shows while its town is hovered, marked by a demand
 * line, or has a train in it. The Build view hangs every name below its dot.
 *
 * Where the map looks is not decided here: useMapView fits the Plan view
 * to the region.
 *
 * @module composables/map/useTowns
 */

import { shallowRef, watch, onUnmounted } from 'vue'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import '@geoman-io/leaflet-geoman-free'
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css'

import { storeToRefs } from 'pinia'
import { useMapStore } from '@/stores/map'
import { useDemandCardsStore } from '@/stores/demandCards'
import { useTrainStopStore } from '@/stores/trainStop'
import { useTrainsStore } from '@/stores/trains'
import { PLAN_VIEW } from '@/composables/map/mapViews'
import { useSpotlight } from '@/composables/map/useSpotlight'
import { escapeHtml } from '@/composables/utils'
import { demandMarks } from '@/composables/map/demandMarks'
import {
  COMMODITY_ICON_SIZE,
  commodityIconUrl,
  iconRingOffsets,
  iconRingRadius
} from '@/composables/map/commodityIcons'
import { shapeSize, townIconHtml, townNameOffset } from '@/composables/map/townIcons'
import { layoutTownNames } from '@/composables/map/townNames'

/**
 * The map pane the commodity icons are drawn in: above track (panes 410–430)
 * and below the town dots (Leaflet's marker pane, 600). Where a town's icons
 * spread over a neighboring town's dot, the dot stays on top, so it can
 * still be clicked for its popup.
 */
const COMMODITY_PANE = 'commodities'
const COMMODITY_PANE_Z_INDEX = 590

/**
 * Class on every town dot, name and commodity icon that belongs to a marked
 * demand line. They stay at full strength while the rest are dimmed.
 */
const MARKED_CLASS = 'is-demand-marked'

/**
 * Class on each commodity icon of the town the train stands in, while it may
 * load there: the icon is ringed, and a click on it picks the load up
 */
const PICKABLE_CLASS = 'is-pickable'

/**
 * Class on a town's name when the Plan view has no clear spot for it, which
 * hides it unless one of the classes below shows it again (see map.css)
 */
const NAME_HIDDEN_CLASS = 'is-name-hidden'

/** Class on a town's name while the pointer is over its dot */
const NAME_HOVERED_CLASS = 'is-hovered'

/** Class on the name of a town a train stands in */
const TRAIN_TOWN_CLASS = 'has-train'

/** Class on the map while a demand line is pointed at, which dims the rest */
const HOVERING_CLASS = 'is-demand-hovering'

/**
 * Class on the map while players are picked out in the Plan view, which
 * fades whatever is not theirs (see useSpotlight.js and map.css)
 */
export const SPOTLIGHT_CLASS = 'is-spotlight'

/**
 * Class on whatever stays clear while players are picked out: here, every
 * town dot, name and commodity icon of a town on their networks. Track and
 * trains use it too (see useBuildTrack.js and trainMarkers.js).
 */
export const SPOTLIT_CLASS = 'is-spotlit'

/**
 * How far a town's commodity icons are lifted above its neighbors' while one
 * of them is marked, so no neighbor's icons cover the marked one or its halo.
 * Leaflet stacks markers by latitude; this is well past any difference that
 * makes.
 */
const MARKED_RING_Z_OFFSET = 10000

/** Width of the white rim between a marked dot or icon and its halo, in px */
const HALO_RIM = 2

/** Width of each colored ring in a halo, in px */
const HALO_RING = 3

/**
 * The CSS box-shadow that draws a halo: a white rim, then one ring per
 * color, the first color innermost, and a soft glow round the outside so the
 * halo stands out against the map.
 * @param {Array<string>} colors - The marked lines' colors, at least one
 * @returns {string} A box-shadow value
 */
export function haloShadow(colors) {
  const rings = colors.map((color, i) => `0 0 0 ${HALO_RIM + HALO_RING * (i + 1)}px ${color}`)
  const outer = HALO_RIM + HALO_RING * colors.length
  return [`0 0 0 ${HALO_RIM}px #fff`, ...rings, `0 0 8px ${outer}px ${colors.at(-1)}`].join(', ')
}

/**
 * How far a halo's rim and rings reach out from what it is drawn round. A
 * box-shadow takes no room on the page, so anything laid out beside a haloed
 * element (the off-map labels, see useOffMapMarks) adds this to keep clear.
 * @param {number} count - How many colors the halo has
 * @returns {number} Pixels, on each side
 */
export function haloWidth(count) {
  return HALO_RIM + HALO_RING * count
}

/**
 * Marks or unmarks a town dot, name or commodity icon.
 * @param {HTMLElement} element - The element
 * @param {boolean} isMarked - Whether it belongs to a marked demand line
 * @param {Array<string>} [haloColors] - Colors to halo it in; none for no halo
 */
function setMark(element, isMarked, haloColors) {
  element.classList.toggle(MARKED_CLASS, isMarked)
  element.style.boxShadow = haloColors ? haloShadow(haloColors) : ''
}

/**
 * Composable for managing town markers on the map.
 *
 * @returns {Object} { townsLayer, addTownsToMap }
 */
export function useTowns() {
  // A shallowRef keeps the layer a plain Leaflet object rather than a Vue
  // proxy. This is the layer handed to the map store, which explains why.
  const townsLayer = shallowRef(null)

  /** The layer holding every town's commodity icons, once drawn */
  let commodityLayer = null

  /** Each town with the marker holding its commodity icons: [{ town, marker }] */
  let commodityMarkers = []

  /** The towns drawn, as given to `addTownsToMap` */
  let drawnTowns = []

  /** The map the towns were drawn on, once they have been */
  let townsMap = null

  // get access to isDrawingActive from map store
  const mapStore = useMapStore()
  const { isDrawingActive } = storeToRefs(mapStore)
  const demandCardsStore = useDemandCardsStore()
  const trainStopStore = useTrainStopStore()
  const trainsStore = useTrainsStore()
  const spotlight = useSpotlight()

  /**
   * The town the train can load in from the map, with the commodities it can
   * pick up there, or null. Not while track is being drawn, when a click on
   * the map belongs to the drawing.
   * @returns {{townId: string, industries: Set<string>}|null}
   */
  function pickableIcons() {
    const town = trainStopStore.loadingTown
    if (!town || isDrawingActive.value) return null
    const industries = trainStopStore.pickups
      .filter(({ hasRoom }) => hasRoom)
      .map(({ industry }) => industry)
    return { townId: town.msa, industries: new Set(industries) }
  }

  /**
   * The ids of the towns any player's train stands in.
   * @returns {Set<string>} Town ids (`msa` codes)
   */
  function trainTownIds() {
    const ids = Object.values(trainsStore.trains).map((train) => train.position?.townId)
    return new Set(ids.filter((id) => id != null))
  }

  /**
   * Shows the commodity icons the view calls for, and marks the towns of
   * the demand lines the player has picked out.
   *
   * Every commodity icon shows in the Plan view; in the Build view only the
   * icons of marked lines do. A town that is a marked line's destination or makes its
   * commodity keeps its dot and name clear of the dimming while the line is
   * pointed at; only the destination's dot gets a halo, since the producer's
   * halo goes on the commodity's icon.
   *
   * The names of marked towns, and of towns with a train in them, show even
   * where the Plan view's layout hid them.
   *
   * While players are picked out (see useSpotlight.js), the towns on their
   * networks are marked as spotlit, names and all — which shows their names
   * the same way — and the map is flagged so the rest fade (see map.css).
   */
  function showMarks() {
    if (!townsMap) return
    const { isHovering, lines } = demandCardsStore.markedLines
    const { destinations, producers } = demandMarks(lines, drawnTowns)
    const isPlanView = mapStore.viewMode === PLAN_VIEW
    const pickable = pickableIcons()
    const trainTowns = trainTownIds()
    const spotlitTowns = spotlight.value?.townIds ?? new Set()

    townsLayer.value.eachLayer((marker) => {
      const { name, msa } = marker.feature.properties
      const isMarked = Boolean(destinations[name] || producers[name])
      const isSpotlit = spotlitTowns.has(msa)
      setMark(marker.getElement(), isMarked, destinations[name])
      marker.getElement().classList.toggle(SPOTLIT_CLASS, isSpotlit)
      const nameElement = marker.getTooltip()?.getElement()
      nameElement?.classList.toggle(MARKED_CLASS, isMarked)
      nameElement?.classList.toggle(TRAIN_TOWN_CLASS, trainTowns.has(msa))
      nameElement?.classList.toggle(SPOTLIT_CLASS, isSpotlit)
    })

    commodityMarkers.forEach(({ town, marker }) => {
      const isTrainHere = pickable !== null && pickable.townId === town.msa
      const isSpotlit = spotlitTowns.has(town.msa)
      // One icon per industry, in the same order
      const icons = marker.getElement().querySelectorAll('.commodity-icon')
      town.industries.forEach(({ name }, i) => {
        const colors = producers[town.name]?.[name]
        const isPickable = isTrainHere && pickable.industries.has(name)
        setMark(icons[i], Boolean(colors), colors)
        icons[i].classList.toggle(SPOTLIT_CLASS, isSpotlit)
        icons[i].classList.toggle(PICKABLE_CLASS, isPickable)
        icons[i].title = isPickable ? `Pick up ${name}` : name
        // The train's town shows all it makes, so the player can load from it
        icons[i].hidden = !isPlanView && !colors && !isTrainHere
      })
      const isLifted = producers[town.name] || isTrainHere
      marker.setZIndexOffset(isLifted ? MARKED_RING_Z_OFFSET : 0)
    })

    townsMap.getContainer().classList.toggle(HOVERING_CLASS, isHovering)
    townsMap.getContainer().classList.toggle(SPOTLIGHT_CLASS, spotlight.value !== null)
  }

  watch(() => demandCardsStore.markedLines, showMarks)
  // Players picked out or put back, or their networks grown
  watch(spotlight, showMarks)
  // Keyed on what can be loaded where, so the marks are not redrawn for
  // every change to the train or the hand that leaves that alone
  watch(() => {
    const pickable = pickableIcons()
    return pickable ? `${pickable.townId}|${[...pickable.industries].join('|')}` : ''
  }, showMarks)
  // Keyed on the towns trains stand in, so a train's every move between
  // towns does not redraw the marks unless it changes which towns those are
  watch(() => [...trainTownIds()].sort().join('|'), showMarks)

  /**
   * Picks up the load whose icon was clicked, if it is one of the train's
   * town's. The click goes no further, so the map beneath does not take it
   * too (as a click to draw track from, say).
   * @param {MouseEvent} event - A click in the commodity icons' pane
   */
  function onCommodityClick(event) {
    const icon = event.target.closest?.(`.commodity-icon.${PICKABLE_CLASS}`)
    if (!icon) return
    L.DomEvent.stop(event)
    trainStopStore.pickUp(icon.dataset.industry)
  }
  watch(
    () => mapStore.viewMode,
    () => {
      drawForView()
      showMarks()
    }
  )

  /**
   * Draws every town's dot, name and commodity icons at the current view's
   * sizes (see `shapeSize`), and places the names to suit. A new icon is a
   * new element, so the marks are gone from it: `showMarks` has to follow.
   */
  function drawForView() {
    if (!townsMap) return
    const view = mapStore.viewMode
    townsLayer.value.eachLayer((marker) => {
      marker.setIcon(townDivIcon(marker.feature.properties.size, view))
    })
    commodityMarkers.forEach(({ town, marker }) => marker.setIcon(commodityDivIcon(town, view)))
    placeNames()
  }

  /**
   * Puts every town's name where the view wants it. The Build view hangs
   * each below its dot. The Plan view lays them out so none covers another
   * name, a dot or a commodity icon (see `layoutTownNames`), and hides the
   * names that fit nowhere; a hidden name keeps the spot below its dot, so
   * it shows there when something shows it again.
   *
   * The Plan view's names are measured as the map draws them, so the layout
   * is redone whenever the view could have changed under them: on a change
   * of view, after the map is refitted (a resize), and once the names' font
   * has loaded.
   */
  function placeNames() {
    if (!townsMap) return
    const view = mapStore.viewMode
    const markers = []
    townsLayer.value.eachLayer((marker) => {
      if (marker.getTooltip()?.getElement()) markers.push(marker)
    })
    const defaultSpot = (marker) => townNameOffset(marker.feature.properties.size, view)

    if (view !== PLAN_VIEW) {
      markers.forEach((marker) => setNameSpot(marker, defaultSpot(marker), true))
      return
    }

    // Every name is measured before any is moved, so the browser lays the
    // page out once rather than once per name
    const towns = markers.map((marker) => {
      const town = marker.feature.properties
      const { x, y } = townsMap.latLngToContainerPoint(marker.getLatLng())
      const nameElement = marker.getTooltip().getElement()
      return {
        id: town.msa,
        x,
        y,
        size: town.size,
        population: town.population,
        dotSize: shapeSize(town.size, view),
        icons: commodityOffsets(town, view),
        nameWidth: nameElement.offsetWidth,
        nameHeight: nameElement.offsetHeight
      }
    })
    const { x: width, y: height } = townsMap.getSize()
    const spots = layoutTownNames(towns, { width, height })
    markers.forEach((marker) => {
      const spot = spots.get(marker.feature.properties.msa)
      setNameSpot(marker, spot ? [spot.x, spot.y] : defaultSpot(marker), Boolean(spot))
    })
  }

  /**
   * Moves a town's name to an offset from its town's center, and shows or
   * hides it. It also forgets any hover: a redraw replaces the town's dot,
   * and the pointer leaving a dot that is gone never tells the marker, so a
   * hidden name would otherwise stay shown until the town is next hovered.
   * @param {Object} marker - The town's marker
   * @param {Array<number>} offset - [x, y] from the town's center to the
   *   name's center, in px
   * @param {boolean} isShown - False to hide the name
   */
  function setNameSpot(marker, offset, isShown) {
    const tooltip = marker.getTooltip()
    tooltip.options.offset = L.point(offset)
    tooltip.update()
    tooltip.getElement().classList.toggle(NAME_HIDDEN_CLASS, !isShown)
    tooltip.getElement().classList.remove(NAME_HOVERED_CLASS)
  }

  /** Lays the Plan view's names out again after the map is refitted */
  function onMoveEnd() {
    if (mapStore.viewMode === PLAN_VIEW) placeNames()
  }

  /**
   * A town's dot, sized for a view. The marker is the size of the town's
   * shape, so the shape is what sits on the town's spot.
   * @param {string} size - The town's size
   * @param {string} view - The map's view
   * @returns {Object} Leaflet DivIcon
   */
  function townDivIcon(size, view) {
    const width = shapeSize(size, view)
    return L.divIcon({
      html: townIconHtml(size, view),
      iconSize: [width, width],
      className: 'marker'
    })
  }

  /**
   * Adds town markers, and their commodity icons, to the map.
   *
   * @param {Ref<Object>} map - Reactive reference to Leaflet map instance
   * @param {Ref<Array>} towns - Reactive reference to array of town objects
   */
  const addTownsToMap = (map, towns) => {
    if (!map || !map.value) {
      // Check if map is available and initialized
      console.error('Map instance is not available')
      return
    }

    // Convert town data to GeoJSON format for Leaflet
    // Each town becomes a Point feature with its properties (name, size, industries)
    const geojson = {
      type: 'FeatureCollection',
      features: towns.value.map((town) => {
        // Separate coordinates from other properties
        const { lon, lat, ...properties } = town
        return {
          type: 'Feature',
          properties: properties, // name, size, industries, msa, etc.
          geometry: {
            type: 'Point',
            coordinates: [lon, lat] // GeoJSON uses [lng, lat] order
          }
        }
      })
    }

    // Create Leaflet layer from GeoJSON with custom marker rendering
    townsLayer.value = L.geoJSON(geojson, {
      // pointToLayer is called for each Point feature to create its marker
      pointToLayer: (feature, latlng) => {
        const size = feature.properties.size
        const marker = L.marker(latlng, { icon: townDivIcon(size, mapStore.viewMode) })

        // Towns are part of the board, so no map tool may delete them. Geoman's
        // removal mode — switched on to tear up track — otherwise takes any
        // layer that is clicked, and a clicked town vanished until a reload.
        // `allowRemoval` rather than `pmIgnore`: ignoring the marker outright
        // would also stop track from snapping to the town.
        marker.pm.setOptions({ allowRemoval: false })

        // Bind a tooltip to display the town's name, whole: a hyphen is part
        // of it, as in Winston-Salem, or joins the cities of a merged town,
        // as in Raleigh-Durham (see townSpacing.js)
        marker.bindTooltip(feature.properties.name, {
          permanent: true, // Make the tooltip always visible
          direction: 'center',
          className: 'town-tooltip',
          offset: townNameOffset(size, mapStore.viewMode)
        })

        // A name the Plan view hid shows while the pointer is over the town
        const setHovered = (isHovered) =>
          marker.getTooltip()?.getElement()?.classList.toggle(NAME_HOVERED_CLASS, isHovered)
        marker.on('mouseover', () => setHovered(true))
        marker.on('mouseout', () => setHovered(false))

        // Add a click event handler to display town information
        marker.on('click', () => {
          // exit early if drawing is active
          if (isDrawingActive.value) return

          // Choosing a town for the train: the click is the choice, not a
          // request for the town's popup
          if (mapStore.townPicker) {
            mapStore.townPicker.onPick(feature.properties)
            return
          }

          // In the Plan view a click is a request to build there: the map
          // goes to the Build view over the town, and the popup opens there.
          // (The switch happens at once, so the popup opens on the Build view.)
          if (mapStore.viewMode === PLAN_VIEW) mapStore.showInBuildView([latlng.lat, latlng.lng])

          const options = { className: 'town-popup' }
          // industry content, each with the icon the Plan view shows for it
          const indContent =
            feature.properties.industries.length > 0
              ? feature.properties.industries
                  .map(
                    (industry) =>
                      `<li><img class="town-popup__icon" src="${commodityIconUrl(industry.industry)}" alt="">${industry.name}</li>`
                  )
                  .join('')
              : '<li>None</li>'
          const townInfo = `<div class="has-text-centered mb-3">
      <div class="title is-4 has-text-dark mb-2">${feature.properties.name}</div>
      <span class="has-text-grey-dark">Size: ${feature.properties.size}</span></div>
      <ul>Industries:${indContent}</ul>
      `
          L.popup(options).setLatLng(latlng).setContent(townInfo).openOn(map.value)
        })

        return marker
      }
    }).addTo(map.value)

    townsMap = map.value
    if (!townsMap.getPane(COMMODITY_PANE)) {
      const pane = townsMap.createPane(COMMODITY_PANE)
      pane.style.zIndex = COMMODITY_PANE_Z_INDEX
      L.DomEvent.on(pane, 'click', onCommodityClick)
    }
    drawnTowns = towns.value
    commodityMarkers = drawnTowns.map((town) => ({ town, marker: createCommodityMarker(town) }))
    commodityLayer = L.layerGroup(commodityMarkers.map(({ marker }) => marker)).addTo(townsMap)
    showMarks()

    placeNames()
    townsMap.on('moveend', onMoveEnd)
    // The names are measured in their own font; until it has loaded they
    // are drawn, and measured, in a fallback of another width
    document.fonts?.ready.then(placeNames)
  }

  /**
   * Makes the marker that holds one town's commodity icons, fanned over the
   * top of the town's dot. Each icon names its commodity on hover.
   *
   * The marker itself is zero-sized and takes no clicks, and sits in a pane
   * below the town dots, so every dot still opens its popup. Geoman is told
   * to ignore it: it is not something track can snap to or a player can
   * remove.
   *
   * @param {Object} town - Town with lat, lon, size and industries
   * @returns {Object} Leaflet marker
   */
  const createCommodityMarker = (town) =>
    L.marker([town.lat, town.lon], {
      icon: commodityDivIcon(town, mapStore.viewMode),
      pane: COMMODITY_PANE,
      interactive: false,
      keyboard: false,
      pmIgnore: true
    })

  /**
   * A town's commodity icons, fanned round its dot as a view draws the dot.
   * @param {Object} town - Town with size and industries
   * @param {string} view - The map's view
   * @returns {Object} Leaflet DivIcon
   */
  function commodityDivIcon(town, view) {
    const offsets = commodityOffsets(town, view)
    const half = COMMODITY_ICON_SIZE / 2
    const html = town.industries
      .map(({ name, industry }, i) => {
        const { x, y } = offsets[i]
        // Offsets are to each icon's center; the image is placed by its corner
        const style = `left:${x - half}px;top:${y - half}px;width:${COMMODITY_ICON_SIZE}px;height:${COMMODITY_ICON_SIZE}px`
        const label = escapeHtml(name)
        return `<img class="commodity-icon" src="${commodityIconUrl(industry)}" alt="${label}" title="${label}" data-industry="${label}" style="${style}" draggable="false">`
      })
      .join('')
    return L.divIcon({ html, className: 'commodity-ring', iconSize: [0, 0] })
  }

  /**
   * Where a town's commodity icons sit round its dot in a view, as offsets
   * from the town's center (see `iconRingOffsets`).
   * @param {Object} town - Town with size and industries
   * @param {string} view - The map's view
   * @returns {Array<{x: number, y: number}>} One offset per icon
   */
  function commodityOffsets(town, view) {
    const count = town.industries.length
    return iconRingOffsets(count, iconRingRadius(shapeSize(town.size, view), count))
  }

  onUnmounted(() => {
    townsMap?.off('moveend', onMoveEnd)
    // Nothing still pending (the names' font loading, say) reaches the map
    townsMap = null
    if (townsLayer.value) {
      townsLayer.value.clearLayers()
    }
    commodityLayer?.remove()
  })

  return {
    townsLayer,
    addTownsToMap
  }
}
