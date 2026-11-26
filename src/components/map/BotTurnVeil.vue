<!--
  BotTurnVeil.vue

  Covers the map while computer players take their turns in a game with
  people in it (see useBotRunner.js): the map dims and blurs behind a
  spinner and whose turn it is. A computer player works out its whole turn
  at once, which holds the browser up for a moment; under the veil, the map
  is not seen stalling or jumping meanwhile, and the veil lifts — fading out
  — once a person's turn comes round, on the board as the computer players
  left it.

  The spinner turns by a CSS animation of `transform`, which the browser
  runs apart from the page's scripts, so it keeps turning while a turn is
  being worked out.

  @prop {boolean} isPlanning - Whether the veil is up
  @prop {string} name - Whose turn it is
-->

<script setup>
defineProps({
  isPlanning: { type: Boolean, required: true },
  name: { type: String, default: '' }
})
</script>

<template>
  <Transition name="bot-veil">
    <div v-if="isPlanning" class="bot-veil" role="status" aria-live="polite">
      <div class="bot-veil__card">
        <span class="bot-veil__spinner" aria-hidden="true"></span>
        <p class="bot-veil__text">
          <span class="icon"><i class="fas fa-robot" aria-hidden="true"></i></span>
          {{ name }} is planning their turn…
        </p>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/*
  Over the whole map, its legend and controls too, so nothing on it is
  clicked mid-turn. Leaflet's controls sit at z-index 1000; the legend too.
*/
.bot-veil {
  position: absolute;
  inset: 0;
  z-index: 1100;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--bulma-scheme-main) 55%, transparent);
  backdrop-filter: blur(4px) grayscale(0.3);
  -webkit-backdrop-filter: blur(4px) grayscale(0.3);
}

.bot-veil__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  padding: 1.25rem 1.75rem;
  border-radius: var(--bulma-radius-large);
  background: var(--bulma-scheme-main);
  box-shadow: var(--bulma-shadow);
}

.bot-veil__text {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-weight: 700;
}

/* A ring with one quarter in the brand color, turning */
.bot-veil__spinner {
  width: 2.5rem;
  height: 2.5rem;
  border: 4px solid var(--bulma-border);
  border-top-color: var(--bulma-primary);
  border-radius: 50%;
  animation: bot-veil-spin 0.9s linear infinite;
}

@keyframes bot-veil-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .bot-veil__spinner {
    animation-duration: 3s;
  }
}

/* Up at once, so nothing is seen before it; lifted gently */
.bot-veil-leave-active {
  transition: opacity 0.4s ease-out;
}

.bot-veil-leave-to {
  opacity: 0;
}
</style>
