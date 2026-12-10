/**
 * Turnstile widget (useTurnstile.js)
 *
 * Shows Cloudflare's Turnstile check (see config/reports.js) in an element,
 * and holds its result: a token the feedback form sends with a report, for
 * the Worker to confirm. Most players see only a tick; a few are asked to
 * click.
 *
 * Cloudflare's script is loaded the first time a form needs it, not with
 * the game, so a player who never sends feedback never loads it. A token
 * is good for one report, within five minutes, so after each send, or once
 * it expires, the check is run again (`reset`).
 *
 * @module composables/useTurnstile
 */

import { onMounted, onUnmounted, ref } from 'vue'
import { turnstileSiteKey } from '@/composables/playerReports'

/** Cloudflare's script, told to wait to be asked to show a widget */
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

/** The script's loading, shared by every form; null until first asked */
let scriptLoading = null

/**
 * Loads Cloudflare's script, once.
 * @returns {Promise<Object>} Its `turnstile` object
 */
function loadScript() {
  scriptLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.onload = () => resolve(window.turnstile)
    script.onerror = () => {
      // Let a later form try again
      scriptLoading = null
      reject(new Error('Could not load Turnstile'))
    }
    document.head.appendChild(script)
  })
  return scriptLoading
}

/**
 * @param {Ref<HTMLElement|null>} container - The element to show the widget in
 * @returns {{token: Ref<string>, failed: Ref<boolean>, reset: Function}}
 *   The check's token ('' until it passes, and again once used or
 *   expired); whether the check couldn't be run (its script didn't load,
 *   or Cloudflare gave an error); and a function that runs it again
 */
export function useTurnstile(container) {
  const token = ref('')
  const failed = ref(false)
  let turnstile = null
  let widgetId = null

  onMounted(async () => {
    try {
      turnstile = await loadScript()
    } catch {
      failed.value = true
      return
    }
    // The form may have closed while the script loaded
    if (!container.value) return
    widgetId = turnstile.render(container.value, {
      sitekey: turnstileSiteKey(window.location.hostname),
      callback: (value) => {
        token.value = value
        failed.value = false
      },
      'expired-callback': () => (token.value = ''),
      'error-callback': () => {
        token.value = ''
        failed.value = true
      }
    })
  })

  onUnmounted(() => {
    if (widgetId !== null) turnstile.remove(widgetId)
  })

  /** Runs the check again, for another report */
  function reset() {
    token.value = ''
    if (widgetId !== null) turnstile.reset(widgetId)
  }

  return { token, failed, reset }
}
