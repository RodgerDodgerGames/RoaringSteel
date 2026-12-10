<!--
  GameView.vue

  The main game screen, laid out like a game table filling the browser window:

  ┌──────────────────────────────────────────────┐
  │ top bar: title · round · every player · menu │
  ├───────────────────────────────┬──────────────┤
  │                               │ player dock: │
  │ map (the board) — takes all   │ who & cash,  │
  │ space the other panels leave  │ train, this  │
  │                               │ turn's steps,│
  ├───────────────────────────────┤ End Turn     │
  │ demand cards (collapsible)    │              │
  └───────────────────────────────┴──────────────┘

  On a desktop-sized window the page itself never scrolls; anything that can
  grow (the dock's contents) scrolls inside its own panel. Narrower windows
  fall back to a single stacked column that scrolls as a page.

  Computer players' turns are played here too (see useBotRunner), for as
  long as the game is on screen. While they play in a game with people in
  it, the map is veiled (see BotTurnVeil); the dock is handed the runner
  through provide/inject for the Continue button of a game of computer
  players only.

  In the Plan view, a selector above the legend picks players out (see
  PlayerSpotlight and useSpotlight.js).

  When someone wins, the final standings come up over the table; they can
  be closed to look at the board as it ended, and opened again from the dock.

  This view also owns track building. The build composable draws and removes
  the track layers on the map, so it has to live exactly as long as the map
  does, and this view is the map's parent. It is created here and handed to
  the dock's build controls through provide/inject.

  @emits new-game - The player chose New Game from the Game menu
-->

<script setup>
import { ref, computed, watch, provide, onMounted, onBeforeUnmount } from 'vue'
import { storeToRefs } from 'pinia'

import GameTopBar from '@/components/GameTopBar.vue'
import MainMap from '@/components/map/MainMap.vue'
import MapModeHint from '@/components/map/MapModeHint.vue'
import MapLegend from '@/components/map/MapLegend.vue'
import PlayerSpotlight from '@/components/map/PlayerSpotlight.vue'
import BotTurnVeil from '@/components/map/BotTurnVeil.vue'
import TownStopCard from '@/components/map/TownStopCard.vue'
import PlayerDock from '@/components/panel/PlayerDock.vue'
import DemandStrip from '@/components/demands/DemandStrip.vue'
import GameOverDialog from '@/components/dialogs/GameOverDialog.vue'

import { useGameStore } from '@/stores/game'
import { useMapStore } from '@/stores/map'
import useBuildTrack, { buildTrackKey } from '@/composables/map/useBuildTrack'
import { useBotRunner, botRunnerKey } from '@/composables/bot/useBotRunner'
import { usePlayerStore } from '@/stores/players'
import { PLAN_VIEW } from '@/composables/map/mapViews'
import { usePlayClock } from '@/composables/usePlayClock'

const emit = defineEmits(['new-game'])

// One build-track instance for the whole game. Its onMounted runs after
// MainMap's (a parent mounts after its children), so the map and towns are in
// the store by the time it reads them.
const buildTrack = useBuildTrack()
provide(buildTrackKey, buildTrack)

// Destructured so the template unwraps them; refs nested inside a plain
// object are not unwrapped automatically
const { isDrawingActive, isRemoving } = buildTrack

// Computer players take their turns by themselves while the game is up
const botRunner = useBotRunner()
provide(botRunnerKey, botRunner)
const { isPlanning } = botRunner
const playerStore = usePlayerStore()

// Counts how long the game is played, for the anonymous game stats
usePlayClock()

// While a town is being chosen for the train, what clicking one does
const mapStore = useMapStore()
const pickPrompt = computed(() => mapStore.townPicker?.prompt ?? '')

// Players are picked out only in the Plan view
const isPlanView = computed(() => mapStore.viewMode === PLAN_VIEW)

// The final standings: up as soon as someone wins (or when a finished game
// is loaded), and whenever the dock asks for them again
const { isOver } = storeToRefs(useGameStore())
const isShowingResults = ref(isOver.value)
watch(isOver, (over) => {
  isShowingResults.value = over
})

// Bulma always reserves a vertical scrollbar on <html>. The game screen is
// sized to the window, so that bar would only ever be an empty gutter; this
// class lets the stylesheet below switch it off for as long as the game is up.
const PAGE_CLASS = 'is-game-view'
onMounted(() => document.documentElement.classList.add(PAGE_CLASS))
onBeforeUnmount(() => document.documentElement.classList.remove(PAGE_CLASS))
</script>

<template>
  <div class="game-view">
    <!-- Wrapped because the top bar renders its dialogs alongside the bar, and
         a class passed to a component with several root elements is dropped -->
    <div class="game-view__top">
      <GameTopBar @new-game="emit('new-game')" />
    </div>

    <main class="game-view__board">
      <div class="game-view__map">
        <MainMap />
        <!-- Says which mode the map is in while drawing or removing track -->
        <MapModeHint
          :is-drawing="isDrawingActive"
          :is-removing="isRemoving"
          :pick-prompt="pickPrompt"
        />
        <!-- What the train can load and deliver in the town it just reached -->
        <TownStopCard />
        <!-- Bottom left: the legend, and above it, in the Plan view, the
             selector for picking players out -->
        <div class="game-view__map-corner">
          <!-- What the towns, track and icons on the map mean -->
          <MapLegend />
          <PlayerSpotlight v-if="isPlanView" />
        </div>
        <!-- Over everything on the map while computer players play -->
        <BotTurnVeil :is-planning="isPlanning" :name="playerStore.activePlayer?.name" />
      </div>
      <DemandStrip />
    </main>

    <PlayerDock class="game-view__dock" @show-results="isShowingResults = true" />

    <GameOverDialog
      v-if="isShowingResults"
      @close="isShowingResults = false"
      @new-game="emit('new-game')"
    />
  </div>
</template>

<style>
/*
  Unscoped on purpose: <html> is outside this component. Only applied at the
  desktop sizes where the game fits the window; the stacked narrow layout
  needs the page to scroll.
*/
@media (min-width: 1024px) {
  html.is-game-view {
    overflow: hidden;
  }
}
</style>

<style scoped>
/*
  Desktop: a two-row, two-column grid filling the window exactly. `dvh`
  rather than `vh` so mobile browser toolbars do not push the bottom off
  screen; `vh` is the fallback for browsers without it.

  The dock is 400px wide, room for the Train section's locomotive and three
  cars side by side. On smaller laptop screens (1024–1279px) it narrows to
  340px to leave the map more room; below 1024px it moves under the map at
  full width (see the media query at the end).
*/
.game-view {
  --dock-width: 400px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--dock-width);
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-areas:
    'top top'
    'board dock';
  height: 100vh;
  height: 100dvh;
  background: var(--bulma-scheme-main);
}

.game-view__top {
  grid-area: top;
}

/* The map above the demand strip; the map gets whatever the strip leaves */
.game-view__board {
  grid-area: board;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

/* Positioning context for the mode hint floating over the map */
.game-view__map {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
}

/*
  Bottom-left of the map, clear of the credits (bottom right), above
  Leaflet's panes and controls: the legend at the bottom, the player
  selector above it. Stacked bottom up, so the legend's panel opens upward
  and pushes the selector up with it; the stack stops short of the zoom
  buttons in the top-left corner (6rem leaves room for them and the gap
  below), and a long legend scrolls inside its panel.
*/
.game-view__map-corner {
  position: absolute;
  bottom: 0.75rem;
  left: 0.75rem;
  z-index: 1000;
  display: flex;
  flex-direction: column-reverse;
  align-items: flex-start;
  gap: 0.5rem;
  max-height: calc(100% - 6rem);
}

.game-view__dock {
  grid-area: dock;
  min-height: 0;
}

/* Smaller laptop screens: a narrower dock, so the map keeps its room */
@media (min-width: 1024px) and (max-width: 1279px) {
  .game-view {
    --dock-width: 340px;
  }
}

/*
  Narrow windows: one column — map, cards, then the dock — scrolling as a
  normal page. The map keeps a fixed share of the screen so it never
  collapses to nothing.
*/
@media (max-width: 1023px) {
  .game-view {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto auto;
    grid-template-areas:
      'top'
      'board'
      'dock';
    height: auto;
  }

  .game-view__map {
    height: 60vh;
    flex: none;
  }
}
</style>
