<script setup>
// IMPORTS
import { ref, computed, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import * as turf from '@turf/turf'

// import components
import AreaSelectView from '@/views/AreaSelectView.vue'
import SetupConfirmView from '@/views/SetupConfirmView.vue'
import GameView from './views/GameView.vue'
import WelcomeView from './views/WelcomeView.vue'
import GridProgressModal from './components/setup/GridProgressModal.vue'
import BetaNotice from './components/dialogs/BetaNotice.vue'
import FeedbackDialog from './components/dialogs/FeedbackDialog.vue'
import BetaBadge from './components/BetaBadge.vue'

// import stores
import { useGameStore } from '@/stores/game'
import { useTownsStore } from '@/stores/towns'
import { useGridStore } from '@/stores/grid'
import { useBoardsStore } from '@/stores/boards'
import { useDemandCardsStore } from '@/stores/demandCards'
import { usePlayerStore } from '@/stores/players'
import { useSettingsStore } from '@/stores/settings'

// import composables
import { useGamePersistence } from '@/composables/useGamePersistence'
import { keepStorage } from '@/composables/database'
import { debug } from '@/composables/debug'
import { cellSizeFor } from '@/composables/boardScale'
import { useTheme } from '@/composables/useTheme'
import { boardKey, boardStates } from '@/composables/setup/boards'
import { useGameStats } from '@/composables/gameStats'
import { reportSetupFailure } from '@/composables/errorReports'
import { SETUP_SOURCES } from '@/config/stats'

// setup stores
const townsStore = useTownsStore()
const gameStore = useGameStore()
const gridStore = useGridStore()
const boardsStore = useBoardsStore()
const demandCardsStore = useDemandCardsStore()
const playerStore = usePlayerStore()
const settingsStore = useSettingsStore()

// setup composables
const { autoSave, startNewGame } = useGamePersistence()
// The anonymous game stats: a new game started, or its setup failed
const { reportStarted, reportSetupFailed } = useGameStats()
// The page's light or dark colors follow the Theme setting from the start
useTheme()

// STATE

// which view should be shown (start with welcome). A new game is set up in
// three steps, each its own view: the players (welcome), the board
// (areaSelect), then the Confirm Setup page (setupConfirm), which starts
// the game.
const currentView = ref('welcome')

// The Beta notice opens every page load, over whatever comes first (see
// BetaNotice.vue)
const showBetaNotice = ref(true)

// The feedback form, opened from the Beta notice in its place (the Game
// menu opens its own; see GameTopBar.vue)
const showFeedback = ref(false)

// The Beta notice's Send feedback: the notice closes, and the form opens
function handleBetaFeedback() {
  showBetaNotice.value = false
  showFeedback.value = true
}

// which step the welcome view opens on (see WelcomeView's initialPane)
const welcomePane = ref('gameButtons')

// Props for the view showing; only the welcome view takes any
const viewProps = computed(() =>
  currentView.value === 'welcome' ? { initialPane: welcomePane.value } : {}
)

// track if the setup flow owns the screen (covers the modal, including the
// error state after a failed attempt)
const isSettingUpGame = ref(false)

// track if an attempt is actually in flight, so a second click cannot start a
// concurrent run against the same stores
const isSetupRunning = ref(false)

// region where game is being played
const { region } = storeToRefs(gameStore)

// Cover the whole setup flow, not just grid generation. Town and demand card
// setup runs first and fetches a state's worth of census data, which used to
// happen behind an unchanged screen with the Play Game button still live.
const showProgressModal = computed(() => isSettingUpGame.value)

// View Map
const viewComponents = {
  welcome: WelcomeView,
  areaSelect: AreaSelectView,
  setupConfirm: SetupConfirmView,
  game: GameView
}

// METHODS

// The players are chosen: on to choosing the board
function handlePlayersChosen() {
  debug.log('Players chosen, navigating to area select')
  currentView.value = 'areaSelect'
}

// Back to the players, from the board or from Confirm Setup. The welcome
// view opens straight on them, with the players as they were left.
function handleEditPlayers() {
  welcomePane.value = 'playerSelect'
  currentView.value = 'welcome'
}

// The board is chosen: on to the Confirm Setup page
function handleBoardChosen() {
  currentView.value = 'setupConfirm'
}

// Back to the board, from Confirm Setup. The board chosen stays chosen.
function handleChangeBoard() {
  currentView.value = 'areaSelect'
}

// Handle game loaded event from WelcomeView
function handleGameLoaded() {
  debug.log('Game loaded, navigating to game view')
  currentView.value = 'game'
}

// Handle play game button click
async function handlePlayGameClick() {
  if (!region.value || isSetupRunning.value) return

  isSettingUpGame.value = true
  isSetupRunning.value = true

  // Ask the browser to keep the saves and grids. Not waited for: Firefox
  // asks the player, and setup should not sit behind the question.
  keepStorage()

  // The game is played by the game settings chosen for it, fixed from here
  gameStore.setGameSettings(settingsStore.settings)

  // The board prebuilt, if it is: its file downloaded from our storage and
  // its data put into the browser's database, so the setup below finds it
  // all there and asks nothing of the government's servers. Otherwise null,
  // and the board is built live (see the boards store).
  let prebuilt = null
  try {
    prebuilt = await boardsStore.installPrebuilt(region.value)

    // run setup towns after the region is selected
    // The towns of every state on the board; those whose main city is off
    // the board are left out
    await townsStore.setupTowns(boardStates(region.value), region.value, {
      fromCache: prebuilt !== null
    })
    // Leave the modal up on failure, as for the grid below: it shows the
    // error and offers a retry
    if (townsStore.error) {
      // A data source let the setup down: counted in the game stats, and
      // reported to Sentry with the error the player is shown
      reportSetupFailed(townsStore.failedSource, prebuilt !== null)
      reportSetupFailure(townsStore.error, townsStore.failedSource, region.value, prebuilt !== null)
      return
    }
    // run cost grid setup
    // generate grid using the selected region bounds
    const bounds = turf.bbox(region.value)
    // A state's grid is kept under its FIPS code, a region's under its own key
    const key = boardKey(region.value)
    const generated = prebuilt
      ? await gridStore.playPrebuilt(key, bounds, prebuilt)
      : await gridStore.generateGrid(
          key,
          bounds,
          // As small as the cell budget allows for this region (see boardScale.js)
          cellSizeFor(bounds),
          townsStore.dataWindow.middle
        )

    // Leave the modal up on failure so it can show the error and offer a retry.
    // Entering the game view here would drop the player onto an empty map.
    if (!generated) {
      reportSetupFailed(gridStore.failedSource, prebuilt !== null)
      reportSetupFailure(gridStore.error, gridStore.failedSource, region.value, prebuilt !== null)
      return
    }

    // Leave off any town track cannot reach, such as one on an island too
    // far out to bridge: the grid says where the water is
    await townsStore.dropUnreachableTowns()
    // Then, with the board's towns final, tell apart towns that share a
    // name: "Greenville, SC" and "Greenville, NC"
    townsStore.nameTownsApart()

    // Build the demand deck, then deal every player their opening hand in
    // turn order — the Confirm Setup page committed the players before
    // asking for the game to be set up.
    // After the grid, as payoffs are priced by the terrain each haul crosses
    // (see payoffs.js).
    await demandCardsStore.generateDemandCards()
    demandCardsStore.dealHands(playerStore.players.map((player) => player.id))

    isSettingUpGame.value = false
    // once grid is generated, set view to game
    currentView.value = 'game'
    // auto-save after setup completes
    autoSave()
    reportStarted()
  } catch (e) {
    // A fault in the setup itself, rather than a data source failing: still
    // a failed setup for the stats, and still the error it was, which
    // Sentry catches as it does any other
    reportSetupFailed(SETUP_SOURCES.other, prebuilt !== null)
    throw e
  } finally {
    isSetupRunning.value = false
  }
}

/**
 * The player gave up the game in progress for a new one, from the Game menu
 * (having saved it first, if they wanted to). Goes straight to choosing the
 * players, with this game's players filled in.
 *
 * The game screen is taken down before the game is cleared: cleared while
 * the map and dock were still up, they would be left showing a game that no
 * longer exists.
 */
async function handleNewGame() {
  currentView.value = null
  await nextTick()
  startNewGame()
  welcomePane.value = 'playerSelect'
  currentView.value = 'welcome'
}

// Player asked to retry after a failed town or grid setup
function handleSetupRetry() {
  // Drop the error first so the modal shows progress again straight away,
  // rather than sitting on the old message through the town setup fetch.
  townsStore.clearError()
  gridStore.clearError()
  handlePlayGameClick()
}

// Player backed out of a failed town or grid setup, to choose another board
function handleSetupCancel() {
  townsStore.clearError()
  gridStore.reset()
  isSettingUpGame.value = false
  currentView.value = 'areaSelect'
}
</script>

<template>
  <div id="app">
    <!-- Main Content Section. The game view brings its own top bar. -->
    <component
      :is="viewComponents[currentView]"
      v-if="currentView"
      v-bind="viewProps"
      @players-chosen="handlePlayersChosen"
      @edit-players="handleEditPlayers"
      @board-chosen="handleBoardChosen"
      @change-board="handleChangeBoard"
      @game-loaded="handleGameLoaded"
      @play-game="handlePlayGameClick"
      @new-game="handleNewGame"
    />
    <!-- Grid Progress Modal -->
    <GridProgressModal
      :is-active="showProgressModal"
      cancel-label="Choose Another Board"
      @retry="handleSetupRetry"
      @cancel="handleSetupCancel"
    />
    <BetaNotice
      v-if="showBetaNotice"
      @close="showBetaNotice = false"
      @feedback="handleBetaFeedback"
    />
    <FeedbackDialog v-if="showFeedback" @close="showFeedback = false" />
    <!-- The Beta tag in the top-left corner, on every screen (BetaBadge.vue) -->
    <BetaBadge />
  </div>
</template>

<style scoped>
/* Additional styles for your app can go here */
</style>
