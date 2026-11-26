// useBuildTrack.js
// Vue composable for handling map drawing and cost calculation logic
// Organizes and manages all drawing-related logic, including setup, drawing controls, cost calculations, and utility functions.

import { ref, computed, onMounted, onBeforeUnmount, watch, markRaw, toRaw } from 'vue'
import { useDebounceFn, useThrottleFn, onKeyStroke } from '@vueuse/core'
import L from 'leaflet'
import { storeToRefs } from 'pinia'
import { useMapStore } from '@/stores/map'
import { usePlayerStore } from '@/stores/players'
import { useTrackStore } from '@/stores/track'
import { useGameStore } from '@/stores/game'
import { useGridStore } from '@/stores/grid'
import { lineBlock, END_BLOCKS } from '@/composables/map/buildRules'
import { isEmptyGrid } from '@/composables/map/cellGrid'
import { useTrackBuilder } from '@/composables/trackBuilder'
import { BUILD_VIEW, PLAN_VIEW } from '@/composables/map/mapViews'
import {
  UNOWNED_TRACK_COLOR,
  RAIL_STYLE,
  TIES_STYLE,
  BRIDGE_DECK_STYLE,
  BRIDGE_POST_STYLE,
  LATEST_GLOW_STYLE
} from '@/composables/map/trackStyles'
import { bridgeSpans } from '@/composables/map/bridges'
import { useSpotlight } from '@/composables/map/useSpotlight'
import { SPOTLIT_CLASS } from '@/composables/map/useTowns'
import { gameRules } from '@/config/game'
import { formatCurrency, formatShortCurrency } from '@/composables/utils'

/**
 * Injection key for the one build-track instance a game view runs.
 *
 * The instance has to live as long as the map, because it owns the track
 * layers drawn on it, while the controls that drive it sit in the side dock.
 * The game view creates it and provides it under this key; the controls
 * inject it rather than each starting their own copy.
 */
export const buildTrackKey = Symbol('buildTrack')

/**
 * Main composable function to handle map drawing logic.
 *
 * Works on the map and towns layer held in the map store, and reads them when
 * its host component mounts. The host must therefore mount after the map
 * exists — a parent of the map component qualifies, since a parent's
 * `onMounted` runs after its children's.
 *
 * Whether a finished line is built, and what it costs, is decided by the
 * track builder (trackBuilder.js), the same way for every builder; this
 * composable is the drawing tool in front of it, and draws on the map
 * whatever track the track store holds.
 *
 * @returns {Object} - Exposes reactive state, computed properties, and functions for map drawing
 */
export default function useBuildTrack() {
  // ================== STATE VARIABLES ==================

  const workingLayer = ref(null) // Reference to the currently drawn line layer
  const hintMarkerMoveHandler = ref(null) // Handler for hint marker movement
  const costedHintMarker = ref(null) // The hint marker that handler is bound to
  const existingLineLayers = ref([]) // Leaflet layers for track drawn in this session
  const restoredLineLayers = ref([]) // Leaflet layers redrawn from a saved game
  const isFirstVertexAdded = ref(false) // Flag to track if the first vertex has been added
  const buildError = ref('') // Why the last section could not be built, if it could not
  const budgetNotice = ref('') // That the last line was cut short for money, and why
  const isRemoving = ref(false) // True while removal mode is on

  // The lines that can be clicked in removal mode, one over the removable
  // end of each line built this turn (see `drawRemovalTargets`). Plain
  // Leaflet layers, so not reactive: nothing on screen reads them.
  let removalTargets = []

  /**
   * Cost of the line being drawn, out to the cursor: the vertices placed so
   * far plus the leg the cursor is pulling out from the last one. Repriced
   * from scratch each time (see `priceSection` in
   * trackBuilder.js), so it follows the cursor down as well as up.
   */
  const pendingCost = ref(0)

  /**
   * How many points of the line being drawn are placed. Kept in step by
   * `repriceLine`, which every change to the line goes through, because
   * Geoman's working layer is not reactive itself.
   */
  const placedPoints = ref(0)

  // Where the town markers are, so a vertex placed on one finishes the line
  const townMarkerPositions = ref([])

  // get access to isDrawingActive from map store
  const mapStore = useMapStore()
  const { isDrawingActive } = storeToRefs(mapStore)

  // Whether the mount found a map to attach to, and so whether there is
  // anything for the unmount to take back off
  let isAttached = false

  // the active player drives per-turn build state
  const playerStore = usePlayerStore()

  // completed track is game state, not a map layer, so it lives in its own store
  const trackStore = useTrackStore()
  const gameStore = useGameStore()

  // The cost grid: with none loaded, track cannot be priced or built
  const { grid } = storeToRefs(useGridStore())

  // Decides what may be built, and builds it (see the note above)
  const builder = useTrackBuilder()

  // ================== COMPUTED PROPERTIES ==================

  /**
   * Whether the active player has track they may still tear up.
   *
   * Read from the track store rather than from the layers drawn this session,
   * so it is right in both directions: a player who reloads mid-turn can still
   * reach the refund for track they have already paid for, and a player who
   * has built nothing is not offered a Remove button for the previous
   * player's track.
   */
  const hasRemovableTrack = computed(
    () => trackStore.segmentsBuiltOn(playerStore.activePlayer?.id, gameStore.turn).length > 0
  )

  /**
   * What the active player can still put into track — whichever of cash on hand
   * and this turn's build allowance runs out first.
   */
  const availableToSpend = computed(() =>
    playerStore.availableForTrack(playerStore.activePlayer?.id)
  )

  /**
   * How many dollars short the player is of the line in progress, out to the
   * cursor; 0 while they can pay for it. Only meaningful mid-draw: once a
   * section is built its cost has already come out of `availableToSpend`,
   * and comparing the two would flag every build that spent the last of the
   * allowance.
   *
   * The vertices already placed are always affordable (a click that goes
   * over ends the line — see `setupDrawingEvents`), so this is only ever
   * above 0 while the leg out to the cursor is what costs too much.
   */
  const overBudgetBy = computed(() =>
    isDrawingActive.value ? Math.max(0, pendingCost.value - availableToSpend.value) : 0
  )

  /** True while the line in progress costs more than the player can pay for */
  const isOverBudget = computed(() => overBudgetBy.value > 0)

  /**
   * True while the player is choosing where a line starts: drawing is on and
   * no vertex has been placed yet. This is the only time the cursor shows
   * where a line may begin (see `debouncedCursorValidation`).
   */
  const isChoosingStart = computed(() => isDrawingActive.value && !isFirstVertexAdded.value)

  /**
   * True while a line is being drawn that stopping would build: it has its
   * start and at least one more point. Clicking Build track and placing
   * only the start leaves nothing to build — stopping just drops it. End
   * turn reads this (see useTurn's `canEndTurn`), as a line about to be
   * built is a use of the turn.
   */
  const hasLineToBuild = computed(() => isDrawingActive.value && placedPoints.value >= 2)

  // ================== TURN HANDLING ==================

  /**
   * Clear per-turn build state when play passes to another player, so no
   * pending cost or build error from the last player's turn is left showing.
   * Any drawing or removal left in progress is ended first: neither may carry
   * over into someone else's turn.
   *
   * A line still being drawn is thrown away here, not built: by now the turn
   * is someone else's, and the track builder would refuse it. The End turn
   * button builds it first, while the turn is still the drawing player's
   * (see `stopDrawing`), so this only catches a turn that ended some other
   * way, such as throwing in the hand.
   *
   * Synchronous, so the line is thrown away the moment the turn passes. Right
   * after that, ending the turn hands the map to the next player's view (see
   * the map store's `passView`), and a switch to the Plan view builds a line
   * in progress (see the view watcher below). Left to the end of the tick,
   * this ran after that switch, and the half-drawn line was built and charged
   * to the next player. Handing the turn over can set off this watcher twice
   * (the old player's turn is cleared, then the new one's set); everything
   * here is safe to do twice.
   *
   * Completed track layers are deliberately left on the map; the segments
   * behind them are already recorded in the track store.
   */
  watch(
    () => playerStore.activePlayer?.id,
    () => {
      if (isDrawingActive.value) cancelDrawing()
      stopRemoving()
      resetLineTracking()
    },
    { flush: 'sync' }
  )

  /**
   * Leave removal mode once there is nothing left to remove. The control that
   * switches removal mode off is only shown while there is track to remove, so
   * tearing up the last section would otherwise strand the player in removal
   * mode with no button to leave it.
   */
  watch(hasRemovableTrack, (canRemove) => {
    if (!canRemove) stopRemoving()
  })

  /**
   * Puts the map's own cursor back once the player is no longer choosing
   * where a line starts — the first vertex is down, or drawing has stopped,
   * however it stopped (Stop building, Escape, a finished line, the turn
   * passing on).
   *
   * The "not allowed" cursor is set straight on the map's container, so
   * nothing else ever takes it off. Without this it stayed up after drawing
   * stopped, over the whole map, until the next drawing began.
   *
   * Deferred to the end of the tick on purpose. A click where a line cannot
   * start stops the drawing and starts a fresh one in the same breath (see
   * `setupDrawingEvents`); the player is still choosing, with the cursor
   * still over a place a line cannot start, and a deferred watcher sees no
   * change and leaves "not allowed" up.
   *
   * Watchers stop when the host unmounts, before this could run for the
   * drawing the unmount cancels, so the unmount clears the cursor itself.
   */
  watch(isChoosingStart, (choosing) => {
    if (!choosing && isAttached) mapStore.map.getContainer().style.cursor = ''
  })

  /**
   * Turns the cursor into a red X while the leg out to it costs more than
   * the player can spend, so they can see before clicking that the line will
   * end at the last point (see `.is-over-budget` in map.css). A class rather
   * than an inline cursor: Geoman puts a crosshair on every clickable layer
   * while drawing, and only a style sheet rule can reach those too.
   *
   * Goes off by itself when drawing stops, however it stops, since
   * `isOverBudget` is only ever true mid-draw.
   */
  watch(isOverBudget, (over) => {
    if (isAttached) mapStore.map.getContainer().classList.toggle(OVER_BUDGET_CLASS, over)
  })

  /**
   * Track is only built in the Build view. The Plan view shows the whole
   * region fixed in place, too far out to place track accurately, so
   * switching to it ends any drawing or removal in progress. A line being
   * drawn is built as far as it has been drawn, as Stop building does.
   *
   * Synchronous, so it runs on every switch: a deferred watcher sees only
   * where the view ends up once the tick is over, and would miss a switch to
   * Build and straight back.
   */
  watch(
    () => mapStore.viewMode,
    (view) => {
      if (view !== PLAN_VIEW) return
      stopDrawing()
      stopRemoving()
    },
    { flush: 'sync' }
  )

  // ================== INITIAL SETUP ==================

  /**
   * onMounted hook: Initializes map and marker events and sets default options.
   *
   * Does nothing if the map or its towns never made it into the store — the
   * map component failed to set up, and there is nothing to build on. That is
   * logged rather than thrown, so the failure stays in the map and does not
   * take the rest of the game screen down with it.
   */
  onMounted(() => {
    if (!mapStore.map || !mapStore.townsLayer) {
      console.error('Track building is unavailable: the map did not finish setting up')
      return
    }
    isAttached = true

    initializeTownMarkers() // Set up events for clickable town markers
    mapStore.map.on(mapEvents) // Listen for drawing, removal and cursor movement
    setGeomanOptions() // Configure Geoman drawing tool options
    createTrackPanes() // Make the panes track is drawn in, before any is drawn
    restoreTrackLayers() // Redraw track carried in from a saved game
    initializeCaches() // Note where the town markers are
    showSpotlight() // Any players already picked out
  })

  /**
   * onBeforeUnmount hook: takes back off the map everything the mount put on it.
   *
   * The map outlives the component that runs this composable, so anything left
   * behind keeps working after the component is gone. A later mount then adds a
   * second set on top: every listener fires twice, so a new section is charged
   * for and recorded twice, and every saved section is drawn twice.
   *
   * Runs before unmount rather than after, so the teardown happens while the
   * host's map is certainly still the one in the store.
   */
  onBeforeUnmount(() => {
    if (!isAttached) return

    // A drawing left open would carry on with no listener to price or record it
    if (isDrawingActive.value) cancelDrawing()
    // Likewise removal mode: its targets would be left on the map, still
    // clickable, after their owner is gone
    stopRemoving()
    // The start-point check may have left a "not allowed" cursor on the map,
    // and an over-budget leg a red X: the watchers that clear them have
    // already stopped
    mapStore.map.getContainer().style.cursor = ''
    mapStore.map.getContainer().classList.remove(OVER_BUDGET_CLASS)

    mapStore.map.off(mapEvents)
    removeTownMarkerEvents()
    allTrackLayers().forEach(removeTrackLayer)
    existingLineLayers.value = []
    restoredLineLayers.value = []
    clearGlow()
    isAttached = false
  })

  /**
   * Keeps the track on the map in step with the track store when the store
   * changes from somewhere other than this map: a section built without the
   * map (a computer player, through the track builder), or the whole network
   * swapped by loading a game. Sections drawn or torn up on the map already
   * have their layers sorted by the time this runs, so it finds nothing to do
   * for them.
   *
   * Watches the list of sections itself, not their insides: a new array each
   * time means any section added, removed or replaced sets it off.
   */
  watch(() => [...trackStore.segments], syncTrackLayers)

  /**
   * Keeps removal mode's targets on the ends of the lines while it is on: a
   * line cut back has a new end, and a line torn up whole has none.
   */
  watch(
    () => [...trackStore.segments],
    () => {
      if (isRemoving.value) drawRemovalTargets()
    }
  )

  // A section's bridges are found from the grid and the rivers as it is
  // drawn. The rivers come from a file fetched in the background, and can
  // arrive after a loaded game's track is already on the map; every section
  // is styled again when either changes, so its bridges appear.
  watch([() => builder.boardRules.value.grid, () => builder.boardRules.value.rivers], () => {
    if (!mapStore.map) return
    allTrackLayers().forEach((layer) => {
      if (!mapStore.map.hasLayer(layer)) return
      removeStyling(layer)
      styleTracks(layer, layer.segment?.ownerId)
    })
  })

  // ================== PLAYERS PICKED OUT ==================

  /** What the Plan view picks out (see useSpotlight.js), or null */
  const spotlight = useSpotlight()

  /**
   * The glow lines under the track built on the picked-out players' last
   * turns, in a pane below the ties (see `TRACK_PANES`), so they ring the
   * track rather than covering it. On the map only while there is such track.
   */
  let glowLines = []

  /** Takes every glow line off the map */
  function clearGlow() {
    glowLines.forEach((line) => mapStore.map.removeLayer(line))
    glowLines = []
  }

  /**
   * Marks one track layer's pieces — rail, ties and bridges — as spotlit or
   * not, by whether its builder is picked out. The map fades unmarked track
   * while anyone is (see map.css). Used for every layer when the pick
   * changes, and for a layer whose pieces were just drawn afresh.
   * @param {Object} layer - A track layer, with its `segment` and `decorations`
   */
  function spotlightPieces(layer) {
    const isSpotlit = spotlight.value?.owners.has(layer.segment?.ownerId) ?? false
    ;[layer, ...(layer.decorations ?? [])].forEach((piece) =>
      piece.getElement?.()?.classList.toggle(SPOTLIT_CLASS, isSpotlit)
    )
  }

  /**
   * Shows on the track who is picked out in the Plan view (see
   * useSpotlight.js): marks each layer's pieces, and lights up the track
   * they built on their last turn with a glow beneath it. With nobody picked
   * out, every mark and glow comes off.
   */
  function showSpotlight() {
    if (!isAttached) return
    allTrackLayers().forEach(spotlightPieces)
    clearGlow()
    const latest = spotlight.value?.latestIds
    if (!latest?.size) return
    glowLines = trackStore.segments
      .filter(({ id }) => latest.has(id))
      .map(({ coordinates }) => {
        const latlngs = coordinates.map((point) => L.latLng(point.lat, point.lng))
        return L.polyline(latlngs, { ...LATEST_GLOW_STYLE, pane: GLOW_PANE }).addTo(mapStore.map)
      })
  }

  // After the track's own watchers (flush 'post'), so a section just built or
  // loaded already has its layer to mark
  watch([spotlight, () => [...trackStore.segments]], showSpotlight, { flush: 'post' })

  /**
   * Escape backs out of whichever map mode the player is in, the way it does in
   * most drawing tools. Registered through VueUse so the key listener is taken
   * off the window when the host unmounts.
   *
   * Unlike Stop building, Escape throws a line being drawn away rather than
   * building it, so there is still a way to give up on a line.
   */
  onKeyStroke('Escape', () => {
    if (isDrawingActive.value) cancelDrawing()
    stopRemoving()
  })

  // ================== PUBLIC FUNCTIONS (EXPOSED) ==================

  /**
   * Switches removal mode on or off. While it is on, the far end of each
   * line the active player built this turn lights up under the cursor, and
   * clicking it tears that leg up and refunds it (see `drawRemovalTargets`).
   */
  function toggleRemoveMode() {
    if (isRemoving.value) {
      stopRemoving()
      return
    }
    // Drawing, removing and choosing a town for the train all act on map
    // clicks, so only one may be live. A line being drawn is built first,
    // as Stop building would, so it can be torn up like any other.
    stopDrawing()
    mapStore.setTownPicker(null)
    // Track is torn up in the Build view
    mapStore.setViewMode(BUILD_VIEW)
    isRemoving.value = true
    drawRemovalTargets()
  }

  /** Switches removal mode off, if it is on, and takes its targets off the map */
  function stopRemoving() {
    isRemoving.value = false
    clearRemovalTargets()
  }

  /**
   * Puts a clickable line over the part of each line the active player
   * built this turn that a click would tear up: its last leg, or back to the
   * last point on land where it ends on a bridge (see `removableEnd` in
   * trackBuilder.js). Only the end of a line can come off, so the line is
   * walked back one leg at a time toward where it started.
   *
   * The targets are invisible until the cursor is over one, when it lights
   * up in red to show what a click would remove. They sit in a pane of
   * their own above the rails, so they take the click wherever they lie
   * over track.
   */
  function drawRemovalTargets() {
    clearRemovalTargets()
    if (!isAttached) return
    const playerId = playerStore.activePlayer?.id
    removalTargets = trackStore.segmentsBuiltOn(playerId, gameStore.turn).map((segment) => {
      const { stretch } = builder.removableEnd(toRaw(segment).coordinates)
      const latlngs = stretch.map((point) => L.latLng(point.lat, point.lng))
      const target = L.polyline(latlngs, { ...REMOVAL_TARGET_STYLE, pane: REMOVAL_PANE })
      target.on({
        mouseover: () => target.setStyle({ opacity: REMOVAL_HOVER_OPACITY }),
        mouseout: () => target.setStyle({ opacity: 0 }),
        click: () => removeTrackEnd(segment.id)
      })
      return target.addTo(mapStore.map)
    })
  }

  /** Takes removal mode's clickable lines off the map */
  function clearRemovalTargets() {
    removalTargets.forEach((target) => mapStore.map?.removeLayer(target))
    removalTargets = []
  }

  /**
   * Tears up the far end of one of the active player's lines and refunds it,
   * through the track builder, which decides what may come off. The map
   * follows the track store: the line is redrawn shorter, or taken off, by
   * `syncTrackLayers`, and the targets are redrawn for the line's new end.
   * A refusal — a branch still growing out of that end — is shown where
   * build errors are.
   * @param {number} segmentId - The line clicked
   */
  function removeTrackEnd(segmentId) {
    const result = builder.removeTrackEnd(playerStore.activePlayer?.id, segmentId)
    // The panel may still be itemizing a line or showing an old error
    resetLineTracking()
    if (!result.ok) buildError.value = result.error
  }

  // ================== DRAWING CONTROL FUNCTIONS ==================

  /**
   * Initiates line drawing mode on the map, switching the map to the Build
   * view first if the player was looking at the Plan view.
   */
  function startDrawingLine() {
    resetLineTracking()

    // Drawing, removing and choosing a town for the train all act on map
    // clicks, so only one may be live
    stopRemoving()
    mapStore.setTownPicker(null)

    // Cost comes from the grid cells a line crosses, so with no grid every
    // line prices at zero and is built for nothing. Refuse rather than give
    // the map away.
    if (isEmptyGrid(grid.value)) {
      buildError.value = 'The map has not finished loading, so track cannot be priced yet.'
      return
    }

    // Before drawing starts, so the map is already zoomed in and limited to
    // the Build view's range by the time the player places a first point
    mapStore.setViewMode(BUILD_VIEW)
    setTooltips()
    snapToOwnTrackOnly(playerStore.activePlayer?.id)
    mapStore.map.pm.enableDraw('Line', drawingLineStyles(playerStore.activePlayer?.id))
    mapStore.setIsDrawingActive(true)
  }

  /**
   * Lets the line about to be drawn snap to the drawing player's own track,
   * and not to anyone else's.
   *
   * A player builds out from their own network, so that is the only track
   * worth catching the cursor on. Snapping to another player's line pulled
   * the cursor onto it when the player only meant to pass near it or cross
   * it. Crossing is still allowed (see the build rules); the line just no
   * longer jumps onto the other track on the way.
   *
   * Geoman skips any layer whose `snapIgnore` option is true, and builds its
   * list of layers to snap to afresh for each drawing, so setting the option
   * here, just before drawing starts, is enough. Every section is gone over
   * each time, because whose track is "own" changes with the turn. Own track
   * has the option taken off rather than set to false: to Geoman, false
   * means "snap to this even if it is otherwise ignored", which is more than
   * is meant here. Only the rails need it: their ties and bridges never snap
   * (see trackStyles.js).
   *
   * @param {number} playerId - The player about to draw
   */
  function snapToOwnTrackOnly(playerId) {
    allTrackLayers().forEach((layer) => {
      if (layer.segment?.ownerId === playerId) delete layer.options.snapIgnore
      else layer.options.snapIgnore = true
    })
  }

  /**
   * Ends line drawing mode, building the line drawn so far: what Stop
   * building, End turn, Remove a section and switching to the Plan view do.
   * Only Escape throws a line away (and choosing a town for the train, which
   * would otherwise end the train's movement by building).
   *
   * A line with at least two vertices is finished the way Geoman finishes one
   * on a double-click, so it is built by `finalizeDrawing` like any other
   * finished line — checked, cut back to what can be built, and charged. A
   * line with only its start placed has nothing to build, and is simply
   * dropped; so is one Geoman refuses to finish.
   *
   * @returns {boolean} False when the line was cut short or not built at
   *   all, so there is a notice or an error the player needs to see; true
   *   otherwise. End turn uses it to keep the turn open for them to read it.
   */
  function stopDrawing() {
    if (!isDrawingActive.value) return true
    const hasLine = (workingLayer.value?.getLatLngs().length ?? 0) >= 2
    if (hasLine) mapStore.map.pm.Draw.Line._finishShape()
    // Finishing ends drawing; if it did not happen, drawing is still on
    if (isDrawingActive.value) {
      cancelDrawing()
      return true
    }
    return !budgetNotice.value && !buildError.value
  }

  /**
   * Cancels line drawing mode and resets state, throwing away any line drawn
   * so far (Escape, or the turn passing on).
   */
  function cancelDrawing() {
    mapStore.map.pm.disableDraw('Line')
    mapStore.setIsDrawingActive(false)
    // Without this the handler stays held, the next drawing never rebinds one,
    // and every leg of it prices at zero — free track
    resetHintMarkerMoveHandler()
    workingLayer.value = null
  }

  // ================== MAP & MARKER INITIALIZATION ==================

  /**
   * Initializes town markers with click events for starting line drawing.
   * This allows starting a line from specific points (e.g., town markers).
   */
  function initializeTownMarkers() {
    mapStore.townsLayer.eachLayer((layer) => {
      layer.on('click', handleTownClick)
    })
  }

  /**
   * Takes the click handler back off every town marker, so a later mount does
   * not add a second one that places every vertex twice.
   */
  function removeTownMarkerEvents() {
    mapStore.townsLayer.eachLayer((layer) => {
      layer.off('click', handleTownClick)
    })
  }

  /**
   * Places a vertex exactly on a town when its marker is clicked mid-drawing.
   * The marker sits on top of the map and swallows the click, so without this
   * a line could never start or end precisely on a town.
   * @param {Object} e - Leaflet click event from the marker
   */
  function handleTownClick(e) {
    if (isDrawingActive.value) {
      mapStore.map.pm.Draw.Line._createVertex(e.latlng)
    }
  }

  /**
   * Every map-wide listener this composable needs, as one table that is handed
   * to both `map.on` at mount and `map.off` at unmount. Keeping a single list
   * means a listener cannot be added without also being removed — a missed
   * removal is exactly how listeners stacked up across mounts.
   *
   * Leaflet's `off` only removes a listener when given the same function `on`
   * was given, which is why every handler here is a named function.
   */
  const mapEvents = {
    'pm:drawstart': handleDrawStart,
    'pm:create': finalizeDrawing,
    mousemove: handleCursorMove
  }

  /**
   * Picks up the line Geoman has just started, so its vertices can be priced.
   * @param {Object} e - Geoman draw-start event carrying the line being drawn
   */
  function handleDrawStart({ workingLayer: layer }) {
    // markRaw: Geoman fires this line's events on the raw layer, so it is kept
    // raw here too rather than wrapped in a Vue proxy (see the map store)
    workingLayer.value = markRaw(layer)
    setupDrawingEvents()
  }

  function initializeCaches() {
    townMarkerPositions.value = mapStore.townsLayer.getLayers().map((marker) => marker.getLatLng())
  }

  /**
   * Redraws the track held in the track store, so a loaded game comes back with
   * its rail network on the map.
   *
   * Restored layers are kept apart from `existingLineLayers` because that list
   * drives the "track you have built this turn" controls — loading a save is
   * not building.
   */
  function restoreTrackLayers() {
    trackStore.segments.forEach(drawSegment)
  }

  /**
   * Draws one section from the track store onto the map as track.
   * @param {Object} segment - The section
   */
  function drawSegment(segment) {
    const latlngs = segment.coordinates.map((point) => L.latLng(point.lat, point.lng))
    // Created in the rail pane: the layer becomes the track's rail, and a
    // line cannot change pane once it is on the map
    const layer = L.polyline(latlngs, { pane: RAILS_PANE }).addTo(mapStore.map)
    attachSegment(layer, segment)
    // markRaw: a Leaflet layer read back out of a reactive array comes back as
    // a proxy, and Geoman hands back the raw layer, so the two would never
    // compare equal and the cleanup filters below would never match
    restoredLineLayers.value.push(markRaw(layer))
    styleTracks(layer, segment.ownerId)
  }

  /**
   * Brings the map's track into line with the track store: draws any section
   * with no layer, and takes off any layer whose section is no longer there
   * (see the watcher that calls this).
   *
   * Sections are matched to layers by the section object itself, not its id:
   * every game numbers its sections from 1, so after a load a new game's
   * section 1 is not the old game's section 1.
   */
  function syncTrackLayers() {
    if (!isAttached) return
    const segments = new Set(trackStore.segments.map(toRaw))
    const stale = allTrackLayers().filter((layer) => !segments.has(layer.segment))
    stale.forEach(removeTrackLayer)
    existingLineLayers.value = existingLineLayers.value.filter((l) => !stale.includes(l))
    restoredLineLayers.value = restoredLineLayers.value.filter((l) => !stale.includes(l))

    const drawn = new Set(allTrackLayers().map((layer) => layer.segment))
    trackStore.segments.filter((segment) => !drawn.has(toRaw(segment))).forEach(drawSegment)
  }

  /**
   * Every track layer this composable has on the map: sections built since it
   * mounted, plus those redrawn from the store when it mounted.
   * @returns {Array} Track layers
   */
  function allTrackLayers() {
    return [...existingLineLayers.value, ...restoredLineLayers.value]
  }

  /**
   * Takes one section's layer (its rail) off the map, along with the ties
   * and any bridges drawn with it. They are one piece of track to the
   * player, so none may be left behind without the others.
   *
   * Only the map changes here; whether the section also leaves the track store
   * is up to the caller.
   *
   * @param {Object} layer - The track layer
   */
  function removeTrackLayer(layer) {
    removeStyling(layer)
    if (mapStore.map.hasLayer(layer)) mapStore.map.removeLayer(layer)
  }

  // ================== DRAWING EVENT HANDLERS ==================

  /**
   * Sets up events for adding vertices and pricing the line as it grows.
   * This is activated whenever a line drawing starts.
   */
  function setupDrawingEvents() {
    isFirstVertexAdded.value = false // Reset flag for the first vertex

    workingLayer.value.on('pm:vertexadded', (evt) => {
      const addedVertex = evt.latlng // Get the position of the added vertex

      if (!isFirstVertexAdded.value) {
        if (!validateStartPoint(addedVertex)) {
          cancelDrawing() // Cancel if the start point is invalid
          startDrawingLine()
          // A town that is full to the player (see townLimits.js) looks like
          // anywhere else track could start, so they are told why it cannot.
          // Set after the restart, which clears the last error.
          const fullMessage = builder.fullTownAt(playerStore.activePlayer?.id, addedVertex)
          if (fullMessage) buildError.value = fullMessage
        } else {
          isFirstVertexAdded.value = true
          // The cell the line starts in is charged too, so the price starts there
          repriceLine()
          addHintMarkerMoveHandler() // Add movement handler for cost tooltip
        }
      } else {
        // A leg that breaks a build rule is taken straight back off, so the
        // line never holds track that could not be built; the player is told
        // why, and carries on from the vertex before
        // The whole line, not just the new leg: a crossing of water can run
        // over several legs
        const message = builder.whyNotBuildable(workingLayer.value.getLatLngs())
        if (message) {
          const drawing = mapStore.map.pm.Draw.Line
          drawing._removeLastVertex()
          // Geoman puts its own "click to finish" text back on the cursor as it
          // takes the vertex off; the reason is what the player needs there
          drawing._hintMarker?.setTooltipContent(message)
          repriceLine()
          buildError.value = message
          return
        }
        buildError.value = ''

        // Priced here from the vertex itself, not left to the cursor handler:
        // that one is throttled, so it can still be a step behind the click
        repriceLine()

        // A vertex the player cannot pay for ends the line: it is built as
        // far back as the money goes (see `finalizeDrawing`, which makes the
        // cut), and the player is told why it stops short
        if (isOverBudget.value) {
          mapStore.map.pm.Draw.Line._finishShape()
          return
        }

        // Check if the added vertex is on a town marker
        const isOnTown = townMarkerPositions.value.some((townPos) => townPos.equals(addedVertex))
        // if so, then finish the drawing
        if (isOnTown) {
          mapStore.map.pm.Draw.Line._finishShape()
        }
      }
    })
  }

  /**
   * Finalizes the drawing process, stores the completed line, and cleans up temporary state.
   * @param {Object} e - Event object from Geoman with the created layer
   */
  function finalizeDrawing(e) {
    mapStore.setIsDrawingActive(false)
    if (e.layer?.pm?._shape === 'Line') {
      const playerId = playerStore.activePlayer?.id

      // A line that costs more than the player has left, or that ends out on
      // water, is cut back to what can be built rather than thrown away whole
      const fit = builder.fitLine(playerId, e.layer.getLatLngs())
      if (!fit.points) {
        // `discardDrawnLayer` resets the drawing state, the notice included,
        // so the explanation is written after it rather than before
        discardDrawnLayer(e.layer)
        budgetNotice.value = budgetCutMessage(fit)
        return
      }
      if (fit.isCut) e.layer.setLatLngs(fit.points)

      // Built through the track builder, which checks the finished line as a
      // whole — where it starts, the build rules, and whether the player can
      // pay — and prices it by the same rule as the live cost, so the charge
      // matches what was shown however the drawing ended (town, double-click,
      // the Finish tooltip, Stop building or a click over budget)
      const result = builder.buildSection(playerId, e.layer.getLatLngs())
      if (!result.ok) {
        // As above: written after `discardDrawnLayer` clears it
        discardDrawnLayer(e.layer)
        buildError.value = `${result.error} That section was not built.`
        return
      }

      buildError.value = ''
      if (fit.isCut) budgetNotice.value = budgetCutMessage(fit, result.cost)
      attachSegment(e.layer, result.segment)
      existingLineLayers.value.push(markRaw(e.layer))
      styleTracks(e.layer, result.segment.ownerId)
    }
    resetHintMarkerMoveHandler()
    workingLayer.value = null
  }

  /**
   * What the player is told when a line is cut short: how much of it was
   * built, and what stopped it — the turn's building allowance, their cash,
   * a bridge left short of land, or an end beside another player's track
   * (see `fitLine` in trackBuilder.js).
   * @param {Object} fit - What `fitLine` returned for the line
   * @param {number} [builtCost] - What the part built cost; left out when
   *   none of the line was built
   * @returns {string} The message
   */
  function budgetCutMessage(fit, builtCost) {
    const isNoneBuilt = builtCost === undefined
    const built = isNoneBuilt
      ? 'None of this line was built'
      : `Only ${formatCurrency(builtCost)} of this line was built`

    // Where the line was cut back to, and why it could go no further, when
    // the end it would have had is one no line may stop at (see `fitLine`)
    const isWater = fit.backFrom === 'water'
    const backTo = isWater
      ? 'back to the last point on land'
      : "back to the last point clear of other players' track"
    const why = isWater
      ? 'a bridge has to reach land'
      : "track can't stop beside another player's track"

    // Where it ends alone: the player could have paid for it all
    if (!fit.limit) {
      const endsAt = isWater ? 'it ends out on the water' : "it ends beside another player's track"
      return isNoneBuilt ? `${built} — ${endsAt}, and ${why}.` : `${built}, ${backTo} — ${why}.`
    }

    // What ran out, as the player would see it: the allowance is quoted as
    // what was left of it, once some of it has been spent
    const fullAllowance = formatCurrency(gameRules.trackBudgetPerTurn)
    const limit =
      fit.limit === 'cash'
        ? `the ${formatCurrency(fit.available)} cash you had`
        : fit.available < gameRules.trackBudgetPerTurn
          ? `the ${formatCurrency(fit.available)} left of your ${fullAllowance} turn allowance`
          : `your ${fullAllowance} turn allowance`
    if (isNoneBuilt) {
      const endsAt = isWater ? 'ends on water' : "ends beside another player's track"
      return fit.backFrom
        ? `${built} — the only part of it you could pay for ${endsAt}, and ${why}.`
        : `${built} — its first leg would have gone over ${limit}.`
    }
    const where = fit.backFrom ? `, ${backTo}` : ''
    return `${built}${where} — the rest would have gone over ${limit}.`
  }

  /**
   * Takes a just-drawn line back off the map and clears the drawing state that
   * went with it. Used whenever a completed line is refused.
   * @param {Object} layer - The layer Geoman just created
   */
  function discardDrawnLayer(layer) {
    mapStore.map.removeLayer(layer)
    resetHintMarkerMoveHandler()
    // The pending cost describes a line that no longer exists, and leaving it
    // up puts a total next to the message explaining it was not built
    resetLineTracking()
    workingLayer.value = null
  }

  // ================== MAP / STORE SYNCHRONIZATION ==================

  /**
   * Ties a Leaflet layer to the segment it draws, so the map can be kept in
   * step with the store (see `syncTrackLayers`).
   * @param {Object} layer - The track layer
   * @param {Object} segment - The segment it draws
   */
  function attachSegment(layer, segment) {
    layer.segmentId = segment.id
    layer.segment = toRaw(segment)
  }

  // ================== COST TRACKING & TOOLTIP ==================

  /**
   * Attaches the running-cost handler to the hint marker the player is dragging.
   *
   * This is what prices a line, so failing to bind it does not degrade the
   * tooltip — it makes the track free. The guard below skips binding when a
   * handler is already held, which is why `resetHintMarkerMoveHandler` has to
   * run on every path that ends a drawing, cancellation included.
   */
  function addHintMarkerMoveHandler() {
    const hintMarker = mapStore.map.pm.Draw.Line._hintMarker
    if (hintMarker && !hintMarkerMoveHandler.value) {
      // Throttled, not debounced, so the price keeps up while the cursor is
      // still moving: it is redone at most every 100ms, the first move priced
      // at once (leading) and the last one priced once the cursor stops
      // (trailing), so the figure left showing is always where the cursor
      // ended up. A debounce waited for the cursor to rest, so the price
      // stood still for as long as the cursor kept moving.
      hintMarkerMoveHandler.value = useThrottleFn(
        (e) => updateRunningCostTooltip(e.latlng, hintMarker),
        100,
        true,
        true
      )
      // Held so the handler can be taken off the marker it was put on, rather
      // than off whichever marker happens to be current when it is released
      costedHintMarker.value = markRaw(hintMarker)
      hintMarker.on('move', hintMarkerMoveHandler.value)
    }
  }

  /**
   * Releases the running-cost handler once a drawing ends, however it ended.
   *
   * Geoman builds a fresh hint marker on every `enable()` and never clears the
   * old one, so the handler is unbound from the marker it was actually put on.
   * The handler is dropped whether or not that marker is still around: holding
   * a stale one would make `addHintMarkerMoveHandler` skip the next drawing,
   * and every leg of it would then price at zero.
   */
  function resetHintMarkerMoveHandler() {
    if (costedHintMarker.value && hintMarkerMoveHandler.value) {
      costedHintMarker.value.off('move', hintMarkerMoveHandler.value)
    }
    costedHintMarker.value = null
    hintMarkerMoveHandler.value = null
  }

  /**
   * Sets `pendingCost` to the price of the line being drawn: the vertices
   * placed so far, plus the leg out to the cursor when one is given. Every
   * change to the line reprices it through here, so the cost shown can never
   * be left describing an older shape of the line.
   *
   * The price is the track builder's (see `priceSection`), so what is shown
   * is what building will charge.
   *
   * @param {Object} [cursorLatLng] - Where the cursor is, if the leg to it counts
   * @returns {{cost: number, bridges: number}} What the leg to the cursor
   *   adds, and how much of that is bridges: the line's price with the leg
   *   minus the price without, so a cell already paid for is not shown again
   */
  function repriceLine(cursorLatLng) {
    const placed = workingLayer.value.getLatLngs()
    placedPoints.value = placed.length
    const without = builder.priceSection(placed)
    const withLeg = cursorLatLng ? builder.priceSection([...placed, cursorLatLng]) : without
    pendingCost.value = withLeg.total
    return {
      cost: withLeg.total - without.total,
      bridges: withLeg.bridges - without.bridges
    }
  }

  /**
   * Reprices the line out to where the cursor is, and shows the leg the
   * cursor is pulling out on the hint marker's tooltip.
   * @param {Object} latlng - Latitude and longitude of the hint marker
   * @param {Object} hintMarker - The hint marker element to update
   */
  function updateRunningCostTooltip(latlng, hintMarker) {
    // The handler is throttled, so a call can land after its drawing ended,
    // or even after the next one began. Geoman gives every drawing a fresh
    // hint marker, so a call from any marker but the current one is stale.
    if (!workingLayer.value || hintMarker !== costedHintMarker.value) return

    // A leg that could not be built says so instead of giving a price, and the
    // dashed line out to the cursor turns red. Its cost is left out of the
    // line's running total: counted, it could push the total over budget, and
    // the panel would blame money for a leg the border rules out.
    //
    // Checked as if the line were finished here, so a leg ending on water,
    // or beside another player's track, can say so before the player
    // double-clicks and loses the line. Those are only warnings while
    // drawing goes on, and `lineBlock` checks them last, so they are never in
    // the way of a rule that is actually broken.
    const block = lineBlock(
      [...workingLayer.value.getLatLngs(), latlng],
      builder.buildRules.value,
      { isFinished: true }
    )
    const endWarning = END_WARNINGS[END_BLOCKS[block?.reason]] ?? null
    const message = block && !endWarning ? builder.describeBlock(block) : null
    const leg = repriceLine(message ? undefined : latlng)

    // A leg the player cannot pay for says by how much, in red, in place of
    // its price, and the leg and the cursor turn red too (see the watcher on
    // `isOverBudget`): clicking there would end the line at the last point.
    // A broken rule is told first, since that leg could not be built at all.
    const short = message ? 0 : overBudgetBy.value
    hintMarker.setTooltipContent(
      message ??
        (short > 0
          ? `Insufficient funds: -${formatShortCurrency(short)}`
          : `${legTooltip(leg)}${endWarning ? `: ${endWarning}` : ''}`)
    )
    hintMarker
      .getTooltip()
      ?.getElement()
      ?.classList.toggle(OVER_BUDGET_CLASS, short > 0)
    const hintLine = mapStore.map.pm.Draw.Line._hintline
    hintLine?.setStyle({
      color:
        message || short > 0
          ? BLOCKED_LEG_COLOR
          : drawingLineStyles(playerStore.activePlayer?.id).hintlineStyle.color
    })
  }

  /**
   * The cursor's tooltip for a leg that can be built: its cost, and how much
   * of that is bridges, so a costly leg says why.
   * @param {{cost: number, bridges: number}} leg - From `repriceLine`
   * @returns {string} The tooltip's text
   */
  function legTooltip({ cost, bridges }) {
    const price = `Cost: ${formatShortCurrency(cost)}`
    return bridges > 0 ? `${price} (bridge ${formatShortCurrency(bridges)})` : price
  }

  // ================== UTILITY FUNCTIONS ==================

  /**
   * Resets variables tracking the state of the current line drawing.
   * Used when beginning or canceling a new drawing.
   *
   * The notice that the last line was cut short goes too, so it stays up
   * until the player starts their next line (or closes it — see
   * `dismissBudgetNotice`).
   */
  function resetLineTracking() {
    pendingCost.value = 0
    placedPoints.value = 0
    buildError.value = ''
    budgetNotice.value = ''
  }

  /** Closes the notice that the last line was cut short for money */
  function dismissBudgetNotice() {
    budgetNotice.value = ''
  }

  /**
   * Whether the active player may start a line here: in a town the start
   * rule allows (see startRule.js) or anywhere on their own track
   * (see the track builder).
   * @param {Object} latlng - Where the line would start
   * @returns {boolean} True if it may start here
   */
  function validateStartPoint(latlng) {
    return builder.canStartAt(playerStore.activePlayer?.id, latlng)
  }

  // ================== MAP OPTIONS & CURSOR SETUP ==================

  /**
   * Shows a "not allowed" cursor over places a line cannot start from, so a
   * player can see where track may begin before they click.
   *
   * Debounced because mousemove fires on every pixel. That means a check can
   * land after the player has stopped choosing — placed the first vertex,
   * or stopped building — so it checks again before touching the cursor;
   * otherwise a late check would put "not allowed" back up after the watcher
   * on `isChoosingStart` had cleared it.
   */
  const debouncedCursorValidation = useDebounceFn((latlng) => {
    if (!isChoosingStart.value) return
    const cursorStyle = validateStartPoint(latlng) ? 'default' : 'not-allowed'
    mapStore.map.getContainer().style.cursor = cursorStyle
  }, 50)

  /**
   * Re-checks the cursor as it moves, but only while the player is choosing
   * where a line starts — once the first vertex is down, anywhere is fair game.
   * @param {Object} e - Leaflet mousemove event
   */
  function handleCursorMove(e) {
    if (isChoosingStart.value) {
      debouncedCursorValidation(e.latlng)
    }
  }

  /**
   * Sets the text Geoman shows by the cursor while drawing. The first point's
   * text is the start rule, which is this game's (see startRule.js); a game
   * loaded during play may have a different one, so this is set again as
   * each drawing starts.
   */
  function setTooltips() {
    mapStore.map.pm.setLang('en', {
      tooltips: {
        placeMarker: 'Place your marker here!',
        firstVertex: builder.startRule(),
        continueLine: '',
        finishLine: 'Click to finish the track'
      }
    })
  }

  /**
   * Configures Geoman global drawing options, including tooltips and snapping behavior.
   */
  function setGeomanOptions() {
    setTooltips()

    mapStore.map.pm.setGlobalOptions({
      snappable: true,
      // In screen pixels, so the same at every zoom: about a town icon's
      // width, so the line catches a town or a track end once the cursor is
      // on it, not from well outside it
      snapDistance: 15,
      // The line's own colors are not set here: they belong to whoever is
      // drawing, so startDrawingLine passes them each time (drawingLineStyles)
      markerStyle: { draggable: true, color: 'red' },
      // Geoman puts both the line being drawn and the finished line it hands
      // over in its "layer pane", overriding any pane passed with the line's
      // own options. Making that the rail pane does two jobs: the finished line
      // is already where it belongs as the track's rail, and the line being
      // drawn sits above the ties and bridges of existing track, so it never
      // disappears under them where it meets or crosses it.
      panes: { layerPane: RAILS_PANE }
    })
  }

  // ================== TRACK STYLING ==================

  /**
   * How the line being drawn looks: solid enough to see the player's color
   * against the map, without hiding the terrain the player is pricing.
   */
  const DRAWING_LINE_STYLE = { weight: 4, opacity: 0.9 }

  /**
   * The color the leg out to the cursor turns while it could not be built.
   * Bulma's danger red, darker than the red a player can pick.
   */
  const BLOCKED_LEG_COLOR = '#cc0f35'

  /**
   * The class that turns the map's cursor into a red X, and the cursor's
   * tooltip red, while the leg out to the cursor costs more than the player
   * can spend (see map.css). The X is drawn in `BLOCKED_LEG_COLOR`.
   */
  const OVER_BUDGET_CLASS = 'is-over-budget'

  /**
   * The rules about where a finished line may end, which are only warnings
   * while a line is still being drawn (see `END_BLOCKS` in buildRules.js),
   * with what the cursor's tooltip tells the player: the line may not stop
   * here, but it is not finished yet, so keep going.
   */
  const END_WARNINGS = {
    water: 'keep going, a bridge has to reach land',
    rivalTrack: "keep going, track can't stop beside another player's track"
  }

  /** Leaflet's own line blue, for a line drawn by a player with no color */
  const UNOWNED_DRAWING_COLOR = '#3388ff'

  /**
   * The Leaflet panes finished track is drawn in, one per piece, lowest first.
   *
   * Track is two lines stacked on the same route, both in the owner's color:
   * the ties, and the rail over them; where it crosses water, a bridge's
   * deck and posts go between the ties and the rail. Giving each piece its
   * own pane puts every set of ties below every bridge and every rail, across
   * all sections. With one shared pane, the newest section would be drawn
   * entirely over the older ones, and its wide ties would cut across the
   * rail of another player's track wherever the two meet or cross.
   *
   * Above them all is the pane removal mode's targets go in (see
   * `drawRemovalTargets`), so a target takes the click over the track under it.
   * Below them all is the glow under the track the players picked out in the
   * Plan view built on their last turn (see `showSpotlight`).
   *
   * The panes sit just above Leaflet's overlay pane (z-index 400) and below
   * the town markers (600), so towns stay clickable on top of the track.
   * Geoman draws in the rail pane too (see `setGeomanOptions`).
   */
  const TRACK_PANES = [
    { name: 'trackGlow', zIndex: 415 },
    { name: 'trackTies', zIndex: 420 },
    { name: 'trackBridges', zIndex: 425 },
    { name: 'trackRails', zIndex: 430 },
    { name: 'trackRemoval', zIndex: 440 }
  ]
  const [GLOW_PANE, TIES_PANE, BRIDGES_PANE, RAILS_PANE, REMOVAL_PANE] = TRACK_PANES.map(
    (pane) => pane.name
  )

  /**
   * Removal mode's targets: wider than the track, so the end of a line is
   * easy to hit, and invisible until the cursor is over one (see
   * `drawRemovalTargets`). Leaflet still sends an invisible line the cursor's
   * events, since only its opacity is 0. Kept out of Geoman's snapping, like
   * the ties and bridges.
   */
  const REMOVAL_TARGET_STYLE = {
    color: BLOCKED_LEG_COLOR,
    weight: 14,
    opacity: 0,
    lineCap: 'round',
    lineJoin: 'round',
    snapIgnore: true
  }

  /** How strongly a removal target lights up under the cursor */
  const REMOVAL_HOVER_OPACITY = 0.7

  /**
   * Creates the panes finished track is drawn in, if this map does not have
   * them yet. The panes belong to the map, not to this composable, so a later
   * mount on the same map finds them already there.
   *
   * Each pane holds its own SVG covering the whole map, which would swallow
   * every click meant for a pane below it. So the panes ignore the pointer,
   * and only the lines inside take clicks: Leaflet's CSS turns pointer events
   * back on for any interactive path, which is every track line here.
   */
  function createTrackPanes() {
    TRACK_PANES.forEach(({ name, zIndex }) => {
      if (mapStore.map.getPane(name)) return
      const pane = mapStore.map.createPane(name)
      pane.style.zIndex = zIndex
      pane.style.pointerEvents = 'none'
    })
  }

  /**
   * Geoman's styles for a line while it is being drawn, in the color of the
   * player drawing it, so it looks like their track from the first click.
   *
   * Three lines are involved: the legs already placed (`templineStyle`), the
   * dashed leg following the cursor (`hintlineStyle`), and the finished line
   * Geoman hands over before it is restyled as track (`pathOptions`). The hint
   * line stays dashed, so the leg not yet placed still looks provisional; its
   * dashes are longer than Geoman's, because at this width the line's rounded
   * ends would close up short gaps.
   *
   * All three are always given, even for a player with no color (who gets
   * Leaflet's blue): Geoman keeps whatever styles it was last handed, so
   * leaving one out would draw this player's line in the previous player's
   * color.
   *
   * @param {number} playerId - The player about to draw
   * @returns {Object} Options for Geoman's `enableDraw`
   */
  function drawingLineStyles(playerId) {
    const color = playerStore.colorOf(playerId) ?? UNOWNED_DRAWING_COLOR

    return {
      templineStyle: { color, ...DRAWING_LINE_STYLE },
      hintlineStyle: { color, dashArray: '8,10', ...DRAWING_LINE_STYLE },
      pathOptions: { color, ...DRAWING_LINE_STYLE }
    }
  }

  /**
   * Draws a track layer as railway: a rail over ties, both in the owning
   * player's color, so each player's network can be told apart. Track whose
   * owner is not a player in the game (a damaged save) is black.
   *
   * The layer itself becomes the rail. The ties are one more line on the
   * same route, kept on the layer as its `decorations`, so they come off the
   * map with it. So are the section's bridges, where it crosses lakes, the
   * sea or rivers (see bridges.js): a solid light gray deck over the ties,
   * with a post at each end.
   *
   * @param {Object} layer - A track layer, created in the rail pane
   * @param {number} ownerId - Id of the player who built the track
   */
  function styleTracks(layer, ownerId) {
    const latlngs = layer.getLatLngs()
    const color = playerStore.colorOf(ownerId) ?? UNOWNED_TRACK_COLOR
    layer.setStyle({ color, ...RAIL_STYLE })

    // The board parts only: the track built so far plays no part in where
    // this section's bridges are
    const { grid, rivers } = builder.boardRules.value
    const bridges = isEmptyGrid(grid) ? [] : bridgeSpans(latlngs, grid, rivers)
    layer.decorations = [
      L.polyline(latlngs, { ...TIES_STYLE, color, pane: TIES_PANE }),
      ...bridges.flatMap((span) => [
        L.polyline(span, { ...BRIDGE_DECK_STYLE, pane: BRIDGES_PANE }),
        L.circleMarker(span[0], { ...BRIDGE_POST_STYLE, pane: BRIDGES_PANE }),
        L.circleMarker(span.at(-1), { ...BRIDGE_POST_STYLE, pane: BRIDGES_PANE })
      ])
    ]
    layer.decorations.forEach((decoration) => decoration.addTo(mapStore.map))
    // Fresh pieces carry no marks yet
    spotlightPieces(layer)
  }

  /**
   * Takes a track layer's ties and bridges off the map, leaving the
   * rail (the layer itself) alone. Used before redrawing, and when a section
   * is removed.
   *
   * @param {Object} layer - The track layer whose styling should be cleared
   */
  function removeStyling(layer) {
    layer.decorations?.forEach((decoration) => mapStore.map.removeLayer(decoration))
    layer.decorations = []
  }

  // ================== RETURN EXPOSED METHODS AND STATE ==================

  return {
    pendingCost,
    availableToSpend,
    overBudgetBy,
    buildError,
    budgetNotice,
    dismissBudgetNotice,
    isDrawingActive,
    hasLineToBuild,
    isRemoving,
    startDrawingLine,
    toggleRemoveMode,
    stopDrawing,
    cancelDrawing
  }
}
