<!--
  BetaNotice.vue

  The notice every page load opens with while the game is in Beta (#202):
  that it's in Beta, how to send feedback, that saves may not survive an
  update, and to save long games to a file, since Safari clears a site's
  stored data after seven days without a visit, autosaves and all.

  Shown on every load, not once, by decision: a player coming back after an
  update is told again. So it gets out of the way in one move: its button,
  the X, the background or Escape closes it.

  Its Send feedback link opens the feedback form (FeedbackDialog.vue, #205)
  in its place.

  @emits close - Emitted when the player closes it
  @emits feedback - Emitted when the player asks to send feedback; the
    notice is done with, and the feedback form opens instead
-->

<script setup>
import { onMounted, onUnmounted, ref } from 'vue'

const emit = defineEmits(['close', 'feedback'])

/** The button that closes it, focused so Enter or Space closes it too */
const closeButton = ref(null)

/** Escape closes it, as it does a browser's own dialogs */
function closeOnEscape(event) {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', closeOnEscape)
  closeButton.value?.focus()
})
onUnmounted(() => window.removeEventListener('keydown', closeOnEscape))
</script>

<template>
  <div class="modal is-active">
    <div class="modal-background" @click="emit('close')"></div>
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="beta-title">
      <header class="modal-card-head">
        <p id="beta-title" class="modal-card-title">Roaring Steel is in Beta</p>
        <button class="delete" aria-label="close" @click="emit('close')"></button>
      </header>

      <section class="modal-card-body">
        <!-- Bulma's text styles, inside the body: on the body itself, its
             bottom margin would open a gap above the footer -->
        <div class="content">
          <p>
            Thanks for trying it! The game still changes often, and some things may not work as they
            should.
          </p>
          <ul>
            <li>
              Found a bug, or have an idea?
              <a href="#" @click.prevent="emit('feedback')">Send feedback</a>, here or from the Game
              menu.
            </li>
            <li>
              An update may leave saved games behind, so a game saved today may not load later.
            </li>
            <li>
              For a long game, use <strong>Save to File</strong> now and then. Some browsers, Safari
              among them, clear a site's saved games after a week without a visit.
            </li>
          </ul>
        </div>
      </section>

      <footer class="modal-card-foot">
        <button ref="closeButton" class="button is-primary" @click="emit('close')">
          All aboard
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.modal-card {
  max-width: 520px;
  width: 90vw;
}
</style>
