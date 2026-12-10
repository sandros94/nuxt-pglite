import { fileURLToPath } from 'node:url'

import type { PGliteSocketAction } from 'nuxt-pglite'

const playground = fileURLToPath(new URL('.', import.meta.url))

function drizzleKit(id: string, label: string, command: string): PGliteSocketAction {
  return {
    id,
    label,
    run: async ({ env, terminals }) => {
      if (!terminals) {
        return `Nuxt DevTools is not running. Run "pnpm exec drizzle-kit ${command}" in a terminal instead.`
      }
      // DevTools keeps one terminal per id, so a new run removes the terminal of a finished one.
      const earlier = terminals.sessions.get(id)
      if (earlier?.status === 'running') {
        return 'Already running, see the terminals of Nuxt DevTools.'
      }
      if (earlier) {
        terminals.remove(earlier)
      }
      await terminals.startChildProcess(
        { command: 'pnpm', args: ['exec', 'drizzle-kit', command], cwd: playground, env },
        { id, title: label },
      )
      return 'Started, see the terminals of Nuxt DevTools.'
    },
  }
}

export default defineNuxtConfig({
  compatibilityDate: 'latest',
  devtools: { enabled: true },

  modules: ['nuxt-pglite'],

  runtimeConfig: {
    /**
     * Read by `init` in `nuxt dev`. Absolute, so that it does not depend on
     * the directory the command starts in.
     */
    migrationsDir: fileURLToPath(new URL('./server/database/migrations', import.meta.url)),
  },

  pglite: {
    app: {
      enabled: true,
      options: { dataDir: 'idb://nuxt-pglite' },
    },
    socket: {
      port: 5455,
      env: { DATABASE_URL: (url: string) => url },
      devtoolsActions: [
        {
          id: 'socket-url',
          label: 'Print the socket URL',
          run: ({ socketUrl, env, logger }) => {
            logger.info(socketUrl)
            return { socketUrl, env }
          },
        } satisfies PGliteSocketAction,
        drizzleKit('drizzle-generate', 'Generate a migration', 'generate'),
        drizzleKit('drizzle-studio', 'Open Drizzle Studio', 'studio'),
      ],
    },
  },

  $test: {
    nitro: {
      preset: 'node-server',
    },
  },
})
