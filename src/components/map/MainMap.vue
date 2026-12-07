<!--
  MainMap.vue

  The primary game map component built on Leaflet. Displays:
  - Aerial imagery, with a hillshade over it so the lie of the land stands
    out: a Mapbox map style (basemap.js)
  - Everything outside the region being played grayed out (regionMask.js)
  - The rivers, lakes and sea track has to bridge, with their names (waterLayer.js)
  - Town markers with size-based icons
  - Each town's commodity icons, in the Plan view
  - Interactive popups for town information
  - Every player's train, where it stands (trainMarkers.js)
  - While the player chooses on the map where to run their train, the points
    on the track it can stop at (trackStopMarkers.js)
  - In the Build view, a label on the map's edge for each marked demand
    town off the screen, pointing the way it lies (useOffMapMarks.js)
  - A Credits link in the corner, opening the About dialog, where every
    credit is listed. Beside it, Mapbox's logo and credit line, which
    Mapbox's terms ask for on the map itself (basemap.js).

  Integrates with:
  - mapStore: Stores map instance and view state
  - townsStore: Provides town data for markers
  - useTowns composable: Handles marker rendering
  - useMapView composable: Puts the map in the Plan or Build view chosen in
    the top bar (the game opens in Plan, showing the whole region)

  The map instance is made globally available via the map store
  so other components (like useBuildTrack) can access it.

  The map fills whatever box its parent gives it, and follows that box as it
  changes size (the demand strip below it collapsing, the window resizing).
-->

<script setup>
import { storeToRefs } from 'pinia'
import { onMounted, onUnmounted, ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useTowns } from '@/composables/map/useTowns'
import { useMapView } from '@/composables/map/useMapView'
import { useTownsStore } from '@/stores/towns'
import { useMapStore } from '@/stores/map'
import { useRegionMask } from '@/composables/map/regionMask'
import { useWaterLayer } from '@/composables/map/waterLayer'
import { useTrainMarkers } from '@/composables/map/trainMarkers'
import { useTrackStopMarkers } from '@/composables/map/trackStopMarkers'
import { useOffMapMarks } from '@/composables/map/useOffMapMarks'
import MapCreditsLink from '@/components/map/MapCreditsLink.vue'
import { addBasemap } from '@/composables/map/basemap'

const townsStore = useTownsStore()
const mapStore = useMapStore()
// get towns from store
const { towns } = storeToRefs(townsStore)
const { map } = storeToRefs(mapStore)

const mapContainer = ref(null)
const { addTownsToMap, townsLayer } = useTowns()
const mapView = useMapView()
const regionMask = useRegionMask()
const waterLayer = useWaterLayer()
const trainMarkers = useTrainMarkers()
const trackStopMarkers = useTrackStopMarkers()
const offMapMarks = useOffMapMarks()

onMounted(() => {
  // No starting view: useMapView gives the map its view below. Leaflet's
  // own credit line is left off: basemap.js adds one for Mapbox, and the
  // icons and the rest are credited in About, which the Credits link in the
  // corner opens.
  map.value = L.map(mapContainer.value, { attributionControl: false })

  // add map to store
  mapStore.setMap(map.value)

  // The imagery and hillshade, under everything else (the gray outside the
  // region, the water, the track)
  addBasemap(map.value)

  // Into the Plan view (or whichever the store holds) before the towns go on
  mapView.attach(map.value)

  if (map.value) {
    // The edge of the board: track may not be built in the gray
    regionMask.attach(map.value)
    // The water, which track crosses only on a bridge: drawn over the gray,
    // since water beyond the border may be bridged too
    waterLayer.attach(map.value)
    // add towns to map
    addTownsToMap(map, towns)
    // add townsLayer to store
    mapStore.setTownsLayer(townsLayer.value)
    // the trains, over the towns they stand in
    trainMarkers.attach(map.value)
    // the points on the track a train can stop at, while they are chosen from
    trackStopMarkers.attach(map.value)
    // in the Build view, labels on the edge pointing to marked towns off it
    offMapMarks.attach(map.value)
  }
})

// The map goes when the game screen does (a new game, say). Leaflet keeps
// listening to the window until a map is removed, so one left behind would
// keep working on a container that is gone. The store lets go of it too, so
// nothing reaches the old map before the next game's is made. useTowns,
// called above, takes its layers off first: its own unmount hook was
// registered before this one.
onUnmounted(() => {
  map.value?.remove()
  mapStore.setMap(null)
  mapStore.setTownsLayer(null)
})

// Leaflet measures its container once and only re-measures when told. Without
// this, growing the container (e.g. collapsing the demand strip) leaves a gray
// band of unloaded tiles, and clicks land at the wrong coordinates. The Plan
// view is then refitted so the region still fills the new size.
useResizeObserver(mapContainer, () => {
  map.value?.invalidateSize()
  mapView.refit()
})
</script>

<template>
  <!-- The wrapper holds the map and the Credits link laid over its corner -->
  <div class="game-map-frame">
    <div ref="mapContainer" class="game-map"></div>
    <MapCreditsLink />
  </div>
</template>

<style scoped>
.game-map-frame {
  position: relative;
  height: 100%;
  width: 100%;
}

.game-map {
  height: 100%;
  width: 100%;
}

/*
 * Mapbox's credit line (see basemap.js) sits in the bottom-right corner like
 * the Credits link, with a margin keeping it clear of the link rather than
 * under it. On a narrow map it stays on one line, cut short with "…" before
 * it reaches the Legend button, and opens up in full while the pointer is
 * on it. Touch screens have no pointer to rest on it, so there the line
 * wraps instead, and Mapbox's credits always show in full. Leaflet's bottom-right corner box is only as wide as what's in it,
 * so it is stretched to start 200px in from the left, clear of the Legend,
 * giving the line a width to be cut to. The box lets clicks through
 * (Leaflet's own rule), so stretching it blocks nothing.
 */
.game-map :deep(.leaflet-bottom.leaflet-right) {
  left: 200px;
}

.game-map :deep(.leaflet-control-attribution) {
  margin-right: 56px;
  max-width: calc(100% - 56px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.game-map :deep(.leaflet-control-attribution:hover) {
  white-space: normal;
}

@media (hover: none) {
  .game-map :deep(.leaflet-control-attribution) {
    white-space: normal;
  }
}

/*
 * Mapbox's logo, above the credit line, at the size Mapbox's own maps show
 * it. Mapbox's terms forbid restyling the logo itself; this only sizes the
 * image.
 */
.game-map :deep(.mapbox-logo img) {
  display: block;
  width: 80px;
  height: 20px;
}
</style>
