import { fileURLToPath } from 'node:url'

import type { PGliteSocketAction } from 'nuxt-pglite'

import { DOCS_DATABASE, PINS_SQL } from './app/utils/examples'
import boardQueries from './remark/board-queries'
import { DEPARTURES_SQL, TOGGLE_PIN_SQL, WATCH_PINS_SQL } from './shared/departures'

const studio: PGliteSocketAction = {
  id: 'drizzle-studio',
  label: 'Open Drizzle Studio',
  description: 'Runs `drizzle-kit studio` against the development socket',
  run: async ({ terminals }) => {
    if (!terminals) {
      return 'Nuxt DevTools is not running. Run "pnpm exec drizzle-kit studio" in a terminal instead.'
    }
    // DevTools keeps one terminal per id: remove the one of a finished run first.
    const earlier = terminals.sessions.get('drizzle-studio')
    if (earlier?.status === 'running') {
      return 'Drizzle Studio is already running, see the terminals of Nuxt DevTools.'
    }
    if (earlier) {
      terminals.remove(earlier)
    }
    // `drizzle.config.ts` points at the pinned socket port, so no variable to pass.
    await terminals.startChildProcess(
      { command: 'pnpm', args: ['exec', 'drizzle-kit', 'studio'] },
      { id: 'drizzle-studio', title: 'Drizzle Studio', icon: 'simple-icons:drizzle' },
    )
    return 'Drizzle Studio is starting, see the terminals of Nuxt DevTools.'
  },
}

export default defineNuxtConfig({
  modules: [
    '@nuxt/image',
    '@nuxt/ui',
    '@nuxt/content',
    'nuxt-og-image',
    'nuxt-llms',
    '@nuxtjs/mcp-toolkit',
    'nuxt-pglite',
  ],

  devtools: {
    enabled: true,
  },

  css: ['~/assets/css/main.css'],

  colorMode: {
    preference: 'system',
  },

  icon: {
    clientBundle: { icons: ['lucide:pause', 'lucide:play', 'lucide:pin'] },
  },

  ui: {
    prose: true,
    content: true,
  },

  site: {
    url: 'https://nuxt-pglite.s94.dev',
    name: 'Nuxt PGlite',
  },

  content: {
    build: {
      markdown: {
        highlight: { langs: ['sql'] },
        remarkPlugins: {
          boardQueries: {
            src: fileURLToPath(new URL('./remark/board-queries.ts', import.meta.url)),
            instance: boardQueries,
            // Include the queries in the Markdown cache key, not just the plugin closure.
            options: {
              '-- departures': DEPARTURES_SQL,
              '-- pins': `${PINS_SQL}\n\n${WATCH_PINS_SQL}\n\n${TOGGLE_PIN_SQL}`,
            },
          },
        },
        toc: {
          searchDepth: 1,
        },
      },
    },
    experimental: {
      sqliteConnector: 'native',
    },
  },

  experimental: {
    asyncContext: true,
  },

  compatibilityDate: '2026-06-30',

  runtimeConfig: {
    // The directory Netlify applies on deploy, absolute so that it does not depend on where `nuxt dev` is started from.
    migrationsDir: fileURLToPath(new URL('./netlify/database/migrations', import.meta.url)),
  },

  pglite: {
    // The interactive examples run on the in-browser instance (`app/pglite.config.ts`).
    app: {
      enabled: true,
      options: { dataDir: `idb://${DOCS_DATABASE}` },
    },
    // No PGlite on the server: the API routes use Netlify Database through `NETLIFY_DB_URL`, which the development socket sets in `nuxt dev` (the `netlify` provider) and Netlify sets in production.
    server: {
      enabled: false,
    },
    socket: { port: 5456, provider: 'netlify', devtoolsActions: [studio] },
  },

  llms: {
    domain: 'https://nuxt-pglite.s94.dev',
    title: 'Nuxt PGlite',
    description:
      'Run Postgres in the browser, embed it in Nuxt server routes or connect a Postgres driver to PGlite during development.',
    full: {
      title: 'Nuxt PGlite - Full Documentation',
      description: 'The full documentation of Nuxt PGlite.',
    },
    sections: [
      {
        title: 'Guide',
        contentCollection: 'docs',
        contentFilters: [{ field: 'path', operator: 'LIKE', value: '/guide%' }],
      },
      {
        title: 'Recipes',
        contentCollection: 'docs',
        contentFilters: [{ field: 'path', operator: 'LIKE', value: '/recipes%' }],
      },
      {
        title: 'Deploy',
        contentCollection: 'docs',
        contentFilters: [{ field: 'path', operator: 'LIKE', value: '/deploy%' }],
      },
      {
        title: 'Reference',
        contentCollection: 'docs',
        contentFilters: [{ field: 'path', operator: 'LIKE', value: '/reference%' }],
      },
    ],
  },

  mcp: {
    name: 'Nuxt PGlite',
  },

  ogImage: {
    zeroRuntime: true,
  },

  routeRules: {
    // The areas without an index page open on their first page.
    '/recipes': { redirect: '/recipes/migrations' },
    '/reference': { redirect: '/reference/config-files' },
    '/guide/migration': { redirect: { to: '/guide/upgrade', statusCode: 301 } },
    '/guide/migration/from-v0.4': { redirect: { to: '/guide/upgrade', statusCode: 301 } },
    '/guide/server/options': { redirect: { to: '/guide/server/storage', statusCode: 301 } },
    '/guide/server/advanced': { redirect: { to: '/guide/server/lifecycle', statusCode: 301 } },
    '/guide/client': { redirect: { to: '/guide/app', statusCode: 301 } },
    '/guide/client/advanced': { redirect: { to: '/guide/app/storage', statusCode: 301 } },
    '/guide/client/**': { redirect: { to: '/guide/app/**', statusCode: 301 } },
    '/guide/app/advanced': { redirect: { to: '/guide/app/storage', statusCode: 301 } },
    '/guide/socket/options': { redirect: { to: '/guide/socket/tools', statusCode: 301 } },
    '/guide/socket/advanced': { redirect: { to: '/guide/socket/limits', statusCode: 301 } },
    '/recipes/deploy': { redirect: { to: '/deploy', statusCode: 301 } },
    '/recipes/deploy/**': { redirect: { to: '/deploy/**', statusCode: 301 } },
  },

  prerender: {
    routes: ['/'],
    crawlLinks: true,
  },
})
