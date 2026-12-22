import { createError, useRuntimeConfig } from '#imports'

import { createInstanceProvider } from '../core/holder'
import type { PGliteProvider } from '../core/holder'
import type { PGliteAppInstanceFor } from './config'
import config, { browserTools } from '#pglite/app-config'
import type { createBrowserDatabase } from './database'
import { createInstance } from '#pglite/app-instance'

/**
 * The type of the in-browser instance, as `usePGlite()` returns it: a `PGliteWorker` with the namespaces of the `mainThreadExtensions` in the app's `pglite.config.ts`. With `pglite.app.worker` off it is a `PGlite`, with the namespaces of its `extensions` too.
 *
 * @example
 * ```ts
 * import type { PGliteAppInstance } from '#pglite/app'
 *
 * export async function countItems(pg: PGliteAppInstance) {
 *   return (await pg.query('SELECT count(*) FROM items')).rows
 * }
 * ```
 */
export type PGliteAppInstance = PGliteAppInstanceFor<typeof config>

function createProvider(): PGliteProvider<PGliteAppInstance> {
  // What `createPGliteProvider({ create })` runs. Imported from its own file: the other form of that function imports the PGlite engine, which a build would add as a chunk for the page to prefetch.
  return createInstanceProvider({
    create: createInstance,
    init: config.init,
    dispose: config.dispose,
    runtimeConfig: () => useRuntimeConfig(),
  })
}

let provider: PGliteProvider<PGliteAppInstance> | undefined
let management: ReturnType<typeof createBrowserDatabase> | undefined

export function browserDatabase() {
  if (!import.meta.dev || !browserTools) throw new Error('Browser database management is disabled.')
  management ??= import('./database')
    .then(async ({ createBrowserDatabase }) => {
      const db = await createBrowserDatabase()
      provider = db.provider
      return db
    })
    .catch((error: unknown) => {
      management = undefined
      throw error
    })
  return management
}

/**
 * The provider behind `usePGlite()` in the browser. `use()` creates the instance on the first call. Use `instance` to check for an open instance without creating one, and `close()` to close it.
 *
 * @example
 * ```ts
 * import { pglite } from '#pglite/app'
 *
 * async function signOut() {
 *   await pglite.close()
 * }
 * ```
 */
export const pglite: PGliteProvider<PGliteAppInstance> = {
  use: () =>
    import.meta.dev && browserTools
      ? browserDatabase().then((db) => db.provider.use())
      : (provider ??= createProvider()).use(),
  get instance() {
    return provider?.instance
  },
  close: () =>
    management
      ? management.then((db) => db.provider.close())
      : (provider?.close() ?? Promise.resolve()),
}

/**
 * Returns the in-browser PGlite instance, creating it on the first call: in a worker, or in the tab while `pglite.app.worker` is off. Its type carries the `mainThreadExtensions` of `pglite.config.ts` in the app directory, and in the tab its `extensions` too. Needs `pglite.app.enabled`.
 *
 * Call it from client-only code: a `.client.vue` component, `onMounted`, or an event handler.
 *
 * @throws {Error} When called on the server, during server-side rendering.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * const names = ref<string[]>([])
 *
 * onMounted(async () => {
 *   const pg = await usePGlite()
 *   const { rows } = await pg.query<{ name: string }>('SELECT name FROM items')
 *   names.value = rows.map((row) => row.name)
 * })
 * </script>
 * ```
 */
export function usePGlite(): Promise<PGliteAppInstance> {
  if (import.meta.server) {
    throw createError({
      statusCode: 500,
      message:
        '[nuxt-pglite] `usePGlite()` from `#pglite/app` runs in the browser only: call it in a `.client.vue` component, `onMounted` or an event handler.',
    })
  }

  return pglite.use()
}
