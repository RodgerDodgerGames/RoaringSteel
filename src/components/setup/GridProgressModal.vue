<!--
  GridProgressModal.vue

  Modal overlay shown during grid generation.

  While the fetch is running it reports the current phase and a progress bar.
  The bar fills as a percentage of the step running: the industries fetched
  or the towns placed (see the towns store's setupPercent), then the terrain
  downloads (the grid store's progressPercent), then the towns whose demand
  payoffs are priced (the demand cards store's setupPercent). Each counted
  step starts the bar again from 0. A step with nothing to count shows the bar sliding, with
  no percentage.
  If setup fails — the towns or the grid — it swaps to that store's error
  message with a retry, so a failed setup explains itself instead of leaving a
  stalled bar on screen.

  While a prebuilt board is looked up and downloaded (see the boards store)
  it says so, with the bar sliding.

  @prop isActive - Controls modal visibility
  @prop cancelLabel - What the button that gives up after a failure says
  @emits retry   - Player asked to run grid generation again
  @emits cancel  - Player gave up and wants to go back
-->

<script setup>
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useGridStore } from '@/stores/grid'
import { useTownsStore } from '@/stores/towns'
import { useDemandCardsStore } from '@/stores/demandCards'
import { useBoardsStore } from '@/stores/boards'

defineProps({
  isActive: {
    type: Boolean,
    default: false
  },
  cancelLabel: {
    type: String,
    default: 'Back'
  }
})

defineEmits(['retry', 'cancel'])

const gridStore = useGridStore()
const { currentPhase, progressPercent } = storeToRefs(gridStore)
const {
  error: townsError,
  setupMessage: townsMessage,
  setupPercent: townsPercent
} = storeToRefs(useTownsStore())
// The demand deck is built last, once the grid is in place
const { setupMessage: deckMessage, setupPercent: deckPercent } = storeToRefs(useDemandCardsStore())
const { isDownloading } = storeToRefs(useBoardsStore())

// Towns are set up first, so at most one of the two has failed
const error = computed(() => townsError.value || gridStore.error)

const phaseLabel = computed(() => {
  if (isDownloading.value) return 'Downloading the board…'
  switch (currentPhase.value) {
    case 'initializing':
      return 'Initializing grid…'
    case 'elevation':
      return 'Fetching elevation data…'
    case 'landcover':
      return 'Fetching land cover data…'
    case 'calculating':
      return 'Calculating terrain costs…'
    default:
      // What the deck or the town setup is doing; between steps, a general
      // word
      return deckMessage.value || townsMessage.value || 'Preparing game…'
  }
})

/**
 * How full the bar is: the grid's percentage while it has a phase, the
 * deck's while it is built, and the town setup's otherwise. Null while the
 * step has nothing to count — the grid's 'initializing' among them, which
 * works out the downloads before there is anything to count them against.
 */
const percent = computed(() => {
  if (isDownloading.value || currentPhase.value === 'initializing') return null
  if (currentPhase.value) return progressPercent.value
  return deckMessage.value ? deckPercent.value : townsPercent.value
})

// A step with nothing to count (looking up the data window, a cached fetch,
// assigning industries, setting up the grid) runs the bar indeterminate
// rather than sitting at a misleading 0%
const isIndeterminate = computed(() => percent.value === null)
</script>

<template>
  <div class="modal" :class="{ 'is-active': isActive }">
    <div class="modal-background"></div>
    <!-- A dialog card like the others (roaring-steel.scss, section 7), but
         with no close button: the board is still being built -->
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="grid-progress-title">
      <header class="modal-card-head">
        <p id="grid-progress-title" class="modal-card-title">
          {{ error ? 'Setup Failed' : 'Setting Up Game' }}
        </p>
      </header>

      <section class="modal-card-body has-text-centered">
        <p v-if="error">{{ error }}</p>

        <template v-else>
          <p class="mb-4">{{ phaseLabel }}</p>

          <progress
            class="progress is-warning is-medium"
            :value="isIndeterminate ? undefined : percent"
            max="100"
          >
            <template v-if="!isIndeterminate">{{ percent }}%</template>
          </progress>

          <p v-if="!isIndeterminate" class="has-text-grey">{{ percent }}% complete</p>
        </template>
      </section>

      <!-- Only a failed setup has choices to make -->
      <footer v-if="error" class="modal-card-foot buttons">
        <button class="button is-primary" @click="$emit('retry')">Try Again</button>
        <button class="button is-light" @click="$emit('cancel')">{{ cancelLabel }}</button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.modal-card {
  max-width: 400px;
  width: 90vw;
}

.progress {
  margin-bottom: 1rem;
}
</style>
