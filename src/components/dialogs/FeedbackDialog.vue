<!--
  FeedbackDialog.vue

  The feedback form (#205): a bug, an idea or anything else, which the
  site's Worker files as an issue in the game's public GitHub repo (see
  composables/playerReports.js and worker/reports.js). Opens from the Beta
  notice and the Game menu.

  The player picks the kind, writes a message, and may give an email for a
  reply. The form says plainly that all of it will be public. For a bug,
  during a game, they may attach the game, which is kept privately for the
  developer. The game adds its version, the browser and the board.

  Cloudflare's Turnstile check (useTurnstile.js) has to pass before the
  report can be sent. Once it's filed, the form says so, with a link to the
  issue, and offers to close.

  @emits close - Emitted when the player closes it
-->

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { usePlayerReports } from '@/composables/playerReports'
import { useTurnstile } from '@/composables/useTurnstile'
import { EMAIL, MAX_MESSAGE_CHARS, REPORT_KINDS } from '@/config/reports'

const emit = defineEmits(['close'])

const { canAttachGame, sendReport } = usePlayerReports()

/** The element Turnstile's check shows in */
const turnstileBox = ref(null)
const { token, failed: turnstileFailed, reset: resetTurnstile } = useTurnstile(turnstileBox)

// The form's fields
const kind = ref('bug')
const message = ref('')
const email = ref('')
/** Whether to attach the game in play; on by default, since it helps most */
const attachGame = ref(true)

/** Whether a game is in play to attach, read as the form opens */
const hasGame = canAttachGame()

/** Whether the report is on its way */
const isSending = ref(false)

/** Why the last send failed, or '' */
const errorMessage = ref('')

/** What came of the report once it's filed (see reportOutcome), or null */
const filed = ref(null)

/** Whether the player has left the email field, after which a bad address is pointed out */
const emailVisited = ref(false)

/**
 * Whether the email typed isn't one the Worker would take (the same rule;
 * see config/reports.js). Blank is fine: it's optional.
 */
const emailIsBad = computed(() => email.value.trim() !== '' && !EMAIL.test(email.value.trim()))

/**
 * Whether the report can be sent: a message, a good email or none, a
 * passed check, and not sending already
 */
const canSend = computed(
  () =>
    message.value.trim().length > 0 && !emailIsBad.value && token.value !== '' && !isSending.value
)

/**
 * Whether the form may close without being asked by its own buttons (by
 * Escape or a click on the background): not while sending, and not with a
 * message typed and not yet sent, which would be lost to a stray key or click
 */
const canDismiss = computed(
  () => !isSending.value && (filed.value !== null || message.value.trim() === '')
)

/**
 * Sends the report. A failure leaves the form as it was, with the reason
 * showing and the check run again, so the player can send it again.
 */
async function handleSend() {
  if (!canSend.value) return
  isSending.value = true
  errorMessage.value = ''
  const outcome = await sendReport({
    kind: kind.value,
    message: message.value.trim(),
    email: email.value.trim(),
    attachGame: attachGame.value,
    turnstileToken: token.value
  })
  isSending.value = false
  if (outcome.filed) {
    filed.value = outcome
  } else {
    errorMessage.value = outcome.message
    // Each check is good for one try
    resetTurnstile()
  }
}

/**
 * Escape closes the form, as it does the Beta notice, when it may (see
 * `canDismiss`). Either way the key stops here: it is caught on its way in,
 * before anything else on the page hears it, so the map's own Escape, which
 * throws away a line being drawn, never sees it while the form is open.
 */
function onEscape(event) {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  if (canDismiss.value) emit('close')
}

onMounted(() => window.addEventListener('keydown', onEscape, { capture: true }))
onUnmounted(() => window.removeEventListener('keydown', onEscape, { capture: true }))
</script>

<template>
  <div class="modal is-active">
    <div class="modal-background" @click="canDismiss && emit('close')"></div>
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="feedback-title">
      <header class="modal-card-head">
        <p id="feedback-title" class="modal-card-title">Send Feedback</p>
        <button
          class="delete"
          aria-label="close"
          :disabled="isSending"
          @click="emit('close')"
        ></button>
      </header>

      <!-- Sent -->
      <section v-if="filed" class="modal-card-body">
        <div class="notification is-success is-light mb-0">
          <p class="has-text-weight-bold">Thanks! Your report is on its way.</p>
          <p v-if="filed.url" class="mt-2">
            It's
            <a :href="filed.url" target="_blank" rel="noopener">issue #{{ filed.number }}</a> on
            GitHub, where you can follow it.
          </p>
        </div>
      </section>

      <!-- The form -->
      <section v-else class="modal-card-body">
        <div class="field">
          <label class="label" id="feedback-kind">What is it?</label>
          <div class="buttons has-addons" role="radiogroup" aria-labelledby="feedback-kind">
            <button
              v-for="option in REPORT_KINDS"
              :key="option.kind"
              type="button"
              role="radio"
              class="button"
              :class="{ 'is-primary is-selected': kind === option.kind }"
              :aria-checked="kind === option.kind"
              @click="kind = option.kind"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <div class="field">
          <label class="label" for="feedback-message">Your message</label>
          <div class="control">
            <textarea
              id="feedback-message"
              v-model="message"
              class="textarea"
              rows="5"
              :maxlength="MAX_MESSAGE_CHARS"
              :placeholder="
                kind === 'bug'
                  ? 'What happened, and what did you expect?'
                  : 'Tell us what you think.'
              "
            ></textarea>
          </div>
          <p class="help">{{ message.length }} / {{ MAX_MESSAGE_CHARS }}</p>
        </div>

        <div class="field">
          <label class="label" for="feedback-email">Email (optional)</label>
          <div class="control">
            <input
              id="feedback-email"
              v-model="email"
              class="input"
              :class="{ 'is-danger': emailVisited && emailIsBad }"
              type="email"
              autocomplete="email"
              placeholder="If you'd like a reply"
              @blur="emailVisited = true"
            />
          </div>
          <p v-if="emailVisited && emailIsBad" class="help is-danger">
            That doesn't look like an email address. Check it, or leave it blank.
          </p>
        </div>

        <div v-if="kind === 'bug' && hasGame" class="field">
          <label class="checkbox">
            <input v-model="attachGame" type="checkbox" />
            Attach my current game
          </label>
          <p class="help">
            It helps track the bug down. It's kept privately, for the developer only.
          </p>
        </div>

        <div class="notification is-warning is-light is-size-7">
          <strong>Everything you write here is public.</strong> Your report is posted as an issue on
          the game's GitHub page, where anyone can read it, along with your email if you give one.
          The game adds its version, your browser and the board.
        </div>

        <!-- Cloudflare's check that you're a person -->
        <div ref="turnstileBox" class="turnstile"></div>
        <p v-if="turnstileFailed" class="help is-danger">
          The check that you're a person couldn't run. Please reload the page and try again.
        </p>

        <div v-if="errorMessage" class="notification is-danger is-light mt-3 mb-0">
          {{ errorMessage }}
        </div>
      </section>

      <footer class="modal-card-foot">
        <div class="buttons">
          <button v-if="filed" class="button is-primary" @click="emit('close')">Close</button>
          <template v-else>
            <button
              class="button is-primary"
              :class="{ 'is-loading': isSending }"
              :disabled="!canSend"
              @click="handleSend"
            >
              Send
            </button>
            <button class="button" :disabled="isSending" @click="emit('close')">Cancel</button>
          </template>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.modal-card {
  max-width: 560px;
  width: 90vw;
}

/* Turnstile's widget is a fixed 300 × 65 box; keep its room so the form
   doesn't jump when it appears */
.turnstile {
  min-height: 65px;
}
</style>
