// main.js
// main entry point

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { clearOldStorage } from './composables/database'
import { startErrorReports } from './composables/errorReports'
import { startWebAnalytics } from './composables/webAnalytics'

// the game's web fonts and icons (from npm, served from our own site)
import './assets/fonts.js'
// customized version of bulma, plus the game's font slots and custom styles
import './assets/roaring-steel.scss'

// Saves and caches moved from localStorage to IndexedDB; drop the old ones
clearOldStorage()

const app = createApp(App)

// On the deployed sites only (see config/monitoring.js): errors go to
// Sentry, started before anything mounts so the first moments' errors are
// caught too, and the public site counts its visits
startErrorReports(app)
startWebAnalytics()

app.use(createPinia())

app.mount('#app')
