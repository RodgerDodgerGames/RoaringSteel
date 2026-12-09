<!--
  BetaBadge.vue

  A small "Beta" tag pinned to the top-left corner of every screen while the
  game is in Beta (#202), alongside the notice each page load opens with
  (BetaNotice). It stays in view after the notice is closed, so a player
  who reached the game from a shared link still knows what they're playing.

  By decision it sits above everything, dialogs included, and does nothing
  when clicked: clicks pass straight through it to whatever is underneath.
-->

<template>
  <div class="beta-badge">Beta</div>
</template>

<style scoped>
.beta-badge {
  position: fixed;
  top: 0;
  left: 0;
  /* Above everything: Leaflet's panes and controls (up to 1000), the game's
     top bar (1100) and Bulma's dialogs ($modal-z in roaring-steel.scss) */
  z-index: 2147483647;
  /* Not clickable: clicks land on whatever is beneath it */
  pointer-events: none;
  user-select: none;
  /* A brass tag hanging from the corner, in the label font */
  padding: 0.1rem 0.5rem 0.15rem;
  border-bottom-right-radius: 4px;
  background: var(--bulma-warning);
  color: var(--coal);
  font-family: var(--font-label);
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  line-height: 1.2;
  text-transform: uppercase;
}
</style>
