<!--
  AboutDialog.vue

  What the game is, that it's in Beta, which version this is, where its code
  lives, how to send feedback, what it does with players' information, and
  the credits for everything it is built on (see config/credits.js). The
  wording matches the README's. It describes the game plainly and names no
  other game or publisher (#201). Opens from
  the About button on the New Game steps (AboutButton), from the Game menu
  during play, and from the Credits link on each map.

  The game map shows Mapbox's credit line itself, as Mapbox's terms require
  (see composables/map/basemap.js); every other credit is only here.

  @emits close - Emitted when the player clicks Close, the X, or the background
-->

<script setup>
import { version } from '../../../package.json'
import {
  CENSUS_NOTICE,
  CREDIT_GROUPS,
  ISSUES_URL,
  LICENSE_URL,
  REPOSITORY_URL
} from '@/config/credits'

const emit = defineEmits(['close'])
</script>

<template>
  <div class="modal is-active">
    <div class="modal-background" @click="emit('close')"></div>
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="about-title">
      <header class="modal-card-head">
        <p id="about-title" class="modal-card-title">About Roaring Steel</p>
        <button class="delete" aria-label="close" @click="emit('close')"></button>
      </header>

      <section class="modal-card-body">
        <p>
          A pick-up-and-deliver railroad game played on real maps of the US. Lay track across real
          terrain, carry goods between real towns, and race your rivals to build the richest
          railroad.
        </p>
        <p class="mt-2">
          <strong>Roaring Steel is in Beta.</strong> Things will change, and a game saved in one
          version may not load in the next.
        </p>
        <p class="is-size-7 has-text-grey mt-2">
          Version {{ version }} ·
          <a :href="REPOSITORY_URL" target="_blank" rel="noopener">Source code on GitHub</a>
          (<a :href="LICENSE_URL" target="_blank" rel="noopener">MIT License</a>)
        </p>

        <h3 class="title is-6 mt-5 mb-2">Feedback</h3>
        <p>
          Found a bug, or have an idea? Use <strong>Send feedback</strong> in the Game menu or on
          the Beta notice, or
          <a :href="ISSUES_URL" target="_blank" rel="noopener">open an issue on GitHub</a>.
        </p>

        <h3 class="title is-6 mt-5 mb-2">Privacy</h3>
        <p>
          Roaring Steel has no accounts and collects nothing about you. Your saved games and
          settings stay in this browser.
        </p>
        <p class="mt-2">
          To help balance the game, it sends a few anonymous facts about each game to
          roaringsteel.com: the board, how many people and computer players played, the game
          settings, whether a person or a computer player won, how many rounds and minutes it took,
          and, when a board can't be set up, which data source failed. Nothing kept could tell who
          you are: no names, no saved games, no IP address, and no time of day, only the date.
        </p>
        <p class="mt-2">
          When something goes wrong, the game sends an error report to Sentry, a service for
          tracking down bugs: the error, where in the game's code it happened, your browser, and the
          clicks just before it. Reports carry no names and no saved games, and Sentry is set not to
          store IP addresses. The public site also counts visits with Cloudflare Web Analytics,
          which sets no cookies and doesn't follow you from one visit to the next.
        </p>
        <p class="mt-2">
          Feedback you send is posted publicly, as an issue on the game's GitHub page: your message,
          your email if you give one, the game's version, your browser and the board. A game you
          attach to a bug report is kept privately, for the developer only. Before sending, the form
          runs Cloudflare Turnstile, a check that you're a person. Your IP address is used only to
          limit how many reports can be sent in an hour, and isn't kept.
        </p>
        <p class="mt-2">
          To set up a board, the game downloads public data from the Census Bureau and the U.S.
          Geological Survey, prebuilt boards from boards.roaringsteel.com, and the map's pictures
          from Mapbox. Like any website, those servers see your browser's IP address when it asks
          them for something.
        </p>

        <div v-for="group in CREDIT_GROUPS" :key="group.title" class="mt-5">
          <h3 class="title is-6 mb-2">{{ group.title }}</h3>
          <ul>
            <li v-for="credit in group.credits" :key="credit.name" class="mb-1">
              <a :href="credit.url" target="_blank" rel="noopener">{{ credit.name }}</a>
              <span class="has-text-grey"> — {{ credit.note }}</span>
            </li>
          </ul>
        </div>

        <p class="is-size-7 has-text-grey mt-5">{{ CENSUS_NOTICE }}</p>
      </section>

      <footer class="modal-card-foot">
        <button class="button" @click="emit('close')">Close</button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.modal-card {
  max-width: 600px;
  width: 90vw;
}
</style>
