// main.js
// main entry point

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { clearOldStorage } from './composables/database'

// the game's web fonts and icons (from npm, served from our own site)
import './assets/fonts.js'
// customized version of bulma, plus the game's font slots and custom styles
import './assets/roaring-steel.scss'

// Saves and caches moved from localStorage to IndexedDB; drop the old ones
clearOldStorage()

const app = createApp(App)

app.use(createPinia())

app.mount('#app')
