import { fileURLToPath, URL } from 'node:url'
import { createReadStream, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import VueDevTools from 'vite-plugin-vue-devtools'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import { version } from './package.json'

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

/**
 * The name of the release this build is, for Sentry (see
 * composables/errorReports.js): the game's version and, in CI, the commit
 * it is built from, as `0.7.0+ed7af95`. Each deploy is then told apart in
 * Sentry, though the version changes only now and then.
 */
const release = process.env.GITHUB_SHA
  ? `${version}+${process.env.GITHUB_SHA.slice(0, 7)}`
  : version

/**
 * Uploads the build's source maps to Sentry, so an error report from the
 * deployed game shows the original code rather than the minified bundle
 * (see composables/errorReports.js). It marks each bundle file with an ID
 * matching its source map, which is how Sentry pairs the two.
 *
 * Only in CI's build for a deploy, the one place `SENTRY_AUTH_TOKEN` is set
 * (see .github/workflows/ci.yml): every other build, local ones included,
 * leaves the plugin out and uploads nothing.
 *
 * No commits are linked to the release (that needs Sentry's GitHub app,
 * which the project doesn't use), and the plugin's own usage reports to
 * Sentry are turned off.
 *
 * @param {string|undefined} authToken - Sentry's auth token, if this build has one
 * @returns {Array<Object>} The plugin, or nothing
 */
function sentrySourceMaps(authToken) {
  if (!authToken) return []
  return sentryVitePlugin({
    org: 'roaring-steel',
    project: 'roaring-steel',
    authToken,
    telemetry: false,
    // The release the game reports under, which it is given below
    // (`define`), so the plugin needn't write it into the bundle too
    release: { name: release, inject: false, setCommits: false }
  })
}

// https://vitejs.dev/config/
// Console output is deliberately left in the production bundle: warnings and
// errors always print, and composables/debug.js decides whether debug output
// does, so `?debug` works on the live site too.
export default defineConfig({
  plugins: [
    vue(),
    VueDevTools(),
    localBoards(process.env.BOARDS_DIR ?? 'board-build'),
    // Last, as Sentry asks: it reads the finished bundle
    ...sentrySourceMaps(process.env.SENTRY_AUTH_TOKEN)
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  // The release name, for the game to report under
  define: {
    'import.meta.env.VITE_RELEASE': JSON.stringify(release)
  },
  build: {
    sourcemap: true
  }
})
