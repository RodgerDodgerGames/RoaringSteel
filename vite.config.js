import { fileURLToPath, URL } from 'node:url'
import { createReadStream, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import VueDevTools from 'vite-plugin-vue-devtools'

/**
 * Serves the board builder's local output folder (see
 * scripts/build-boards.mjs) at /boards on the dev server, as our storage
 * serves the published boards (see composables/setup/prebuiltBoards.js and
 * `.env.development`). Board files are sent gzipped with a header saying
 * so, as the storage sends them, so the browser unzips them as it would
 * there.
 *
 * The folder is `board-build/` in this checkout, or wherever `BOARDS_DIR`
 * says: `BOARDS_DIR=../roaring-steel-dev/board-build npm run dev` plays the
 * boards built in another checkout. With no such folder, every request
 * answers 404 and every board is built live.
 *
 * @param {string} folder - The folder to serve
 * @returns {Object} A Vite plugin
 */
function localBoards(folder) {
  const root = resolve(folder)
  return {
    name: 'local-boards',
    configureServer(server) {
      server.middlewares.use('/boards', (req, res, next) => {
        let path
        try {
          const { pathname } = new URL(req.url, 'http://localhost')
          path = resolve(root, '.' + decodeURIComponent(pathname))
        } catch {
          // An address that can't be read
          res.statusCode = 400
          return res.end()
        }
        // Nothing outside the folder
        if (path !== root && !path.startsWith(root + sep)) return next()
        let isFile = false
        try {
          isFile = statSync(path).isFile()
        } catch {
          // No such file: answered 404 below
        }
        if (!isFile) {
          res.statusCode = 404
          return res.end()
        }
        res.setHeader('Content-Type', 'application/json')
        if (path.endsWith('.gz')) res.setHeader('Content-Encoding', 'gzip')
        createReadStream(path)
          // Gone since it was found (the builder rewriting it, say): the
          // request fails, and the dev server carries on
          .on('error', () => {
            res.statusCode = 500
            res.end()
          })
          .pipe(res)
      })
    }
  }
}

// https://vitejs.dev/config/
// Console output is deliberately left in the production bundle: warnings and
// errors always print, and composables/debug.js decides whether debug output
// does, so `?debug` works on the live site too.
export default defineConfig({
  plugins: [vue(), VueDevTools(), localBoards(process.env.BOARDS_DIR ?? 'board-build')],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  build: {
    sourcemap: true
  }
})
