import { defineNuxtPlugin } from '#imports'

import { describeInstance, runAction, runQuery } from '../../core/actions'
import type {
  PGliteActionOutcome,
  PGliteInstanceInfo,
  PGliteQueryOutcome,
} from '../../core/actions'
import type { DatabaseHandler } from '../../devtools/commands'
import { browserDatabase, pglite } from '../pglite'
import config from '#pglite/app-config'

/** What the DevTools page calls on the app, which DevTools hands it as `__NUXT_DEVTOOLS_HOST__.nuxt`. */
export interface PGliteDevtoolsBridge {
  describe: () => Promise<PGliteInstanceInfo>
  database: DatabaseHandler
  run: (id: string) => Promise<PGliteActionOutcome>
  query: (sql: string) => Promise<PGliteQueryOutcome>
}

/** Must match `BRIDGE` in `runtime/devtools/page.html`. `Symbol.for()` keys are shared between same-origin frames. */
const BRIDGE = Symbol.for('nuxt-pglite:devtools')

export default defineNuxtPlugin({
  name: 'nuxt-pglite:devtools',
  env: { islands: false },
  setup(nuxtApp) {
    const bridge: PGliteDevtoolsBridge = {
      // The app's part of the config holds no `extensions`: the worker's part does. Imported here, the page loads the worker's extensions for the tab alone.
      describe: async () => {
        const { default: workerConfig } = await import('#pglite/worker-config')

        return describeInstance({ ...config, extensions: workerConfig.extensions }, 'app')
      },
      run: (id) =>
        runAction(config.devtoolsActions, 'app', id, async () => ({ pg: await pglite.use() })),
      query: (sql) => runQuery(() => pglite.use(), sql),
      database: async (command) => (await browserDatabase()).run(command),
    }
    Object.defineProperty(nuxtApp, BRIDGE, { value: bridge })
  },
})
