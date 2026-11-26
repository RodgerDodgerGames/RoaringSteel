<!--
  PlayerSpotlight.vue

  The selector above the map's legend, in the Plan view, for picking
  players out (see useSpotlight.js): a toggle per player, with their color
  and name, and "All" to pick out everyone. Picked-out players' track,
  towns and trains stay clear and the rest of the board fades back; with
  nobody picked out the Plan view looks as it always does. "All" pressed
  again, with everyone picked out, puts everyone back.

  What is picked out lives in the map store (`spotlitIds`), which also picks
  out the computer player whose turn just ended (see useBotRunner.js) and
  puts nobody back when a person's turn ends.
-->

<script setup>
import { computed } from 'vue'
import { useMapStore } from '@/stores/map'
import { usePlayerStore } from '@/stores/players'

const mapStore = useMapStore()
const playerStore = usePlayerStore()

/** Every player, with whether they are picked out */
const rows = computed(() =>
  playerStore.players.map((player) => ({
    ...player,
    isPicked: mapStore.spotlitIds.includes(player.id)
  }))
)

/** Every player's id, for "All" (see the map store's `toggleSpotlightAll`) */
const everyId = computed(() => playerStore.players.map(({ id }) => id))
const isAll = computed(() => mapStore.isSpotlightAll(everyId.value))
</script>

<template>
  <div class="player-spotlight box" role="group" aria-label="Pick out players' networks">
    <span class="caps-label player-spotlight__label">Show</span>
    <div class="buttons are-small mb-0">
      <button
        :class="['button', 'mb-0', { 'is-info is-selected': isAll }]"
        :aria-pressed="isAll"
        @click="mapStore.toggleSpotlightAll(everyId)"
      >
        All
      </button>
      <button
        v-for="player in rows"
        :key="player.id"
        :class="['button', 'mb-0', { 'is-info is-selected': player.isPicked }]"
        :aria-pressed="player.isPicked"
        @click="mapStore.toggleSpotlight(player.id)"
      >
        <span class="player-spotlight__swatch" :style="{ backgroundColor: player.color }"></span>
        <span>{{ player.name }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.player-spotlight {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.5rem;
  max-width: 24rem;
  margin-bottom: 0;
  padding: 0.4rem 0.5rem;
  box-shadow: var(--bulma-shadow);
}

.player-spotlight__label {
  margin: 0;
}

.player-spotlight .buttons {
  gap: 0.25rem;
}

/* The player's color, as on the setup screen's swatches */
.player-spotlight__swatch {
  display: inline-block;
  width: 0.75rem;
  height: 0.75rem;
  margin-right: 0.35rem;
  border: 1px solid #fff;
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35);
}
</style>
