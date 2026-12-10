import { fileURLToPath } from 'node:url'
import { defineConfig, globalIgnores, includeIgnoreFile } from 'eslint/config'
import js from '@eslint/js'
import pluginVue from 'eslint-plugin-vue'
import prettierRecommended from 'eslint-plugin-prettier/recommended'
import globals from 'globals'

// Replaces the `--ignore-path .gitignore` flag the lint script used to pass,
// which ESLint 9 removed. Keeps dist/, coverage/, and friends out of the run.
const gitignorePath = fileURLToPath(new URL('.gitignore', import.meta.url))

export default defineConfig([
  includeIgnoreFile(gitignorePath),
  globalIgnores(['public/**']),

  js.configs.recommended,
  pluginVue.configs['flat/essential'],

  // Application code runs in the browser.
  {
    files: ['src/**/*.{js,vue}'],
    languageOptions: {
      globals: globals.browser
    }
  },

  // The site's Worker (worker/) runs in Cloudflare's Workers runtime, which
  // offers the web's service worker globals: Request, Response, URL, and so on.
  {
    files: ['worker/**/*.js'],
    languageOptions: {
      globals: globals.serviceworker
    }
  },

  // Config files and anything else at the repo root run in Node.
  {
    files: ['*.js', 'vite.config.js', 'vitest.config.js', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: globals.node
    }
  },

  // Vitest runs with `globals: true` (see vitest.config.js), so the test
  // functions are ambient rather than imported. Listed explicitly because the
  // `globals` package has no vitest set.
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        describe: 'readonly',
        it: 'readonly',
        test: 'readonly',
        expect: 'readonly',
        vi: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly'
      }
    }
  },

  // Must stay last: turns off stylistic rules that would fight Prettier, and
  // reports formatting drift as an ESLint error. Options come from
  // .prettierrc.json rather than being duplicated here.
  prettierRecommended
])
