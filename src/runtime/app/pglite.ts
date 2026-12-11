import { createError, useRuntimeConfig } from '#imports'

import type { PGliteAppInstanceFor } from '../core/config'
import { createInstanceProvider } from '../core/holder'
import type { PGliteProvider } from '../core/holder'
import config from '#pglite/app-config'
import { createInstance } from '#pglite/app-instance'

type Instance = PGliteAppInstanceFor<typeof config>

function createProvider(): PGliteProvider<Instance> {
  /**
   * What `createPGliteProvider({ create })` runs. Imported from its own file:
   * the other form of that function prepares a directory on disk, which a
   * browser build warns about.
   */
  return createInstanceProvider({
    create: createInstance,
    init: config.init,
    dispose: config.dispose,
    runtimeConfig: () => useRuntimeConfig(),
  })
}

let provider: PGliteProvider<Instance> | undefined

/**
 * The provider behind `usePGlite()` in the browser. `use()` creates the
 * instance on the first call. Use `instance` to check for an open instance
 * without creating one, and `close()` to close it.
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
export const pglite: PGliteProvider<Instance> = {
  use: () => (provider ??= createProvider()).use(),
  get instance() {
    return provider?.instance
  },
  close: () => provider?.close() ?? Promise.resolve(),
}

/**
 * Returns the in-browser PGlite instance, creating it on the first call: in
 * a worker, or in the tab while `pglite.app.worker` is off. Its type carries
 * the `mainThreadExtensions` of `pglite.config.ts` in the app directory, and
 * in the tab its `extensions` too. Needs `pglite.app.enabled`.
 *
 * Call it from client-only code: a `.client.vue` component, `onMounted`, or
 * an event handler.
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
export function usePGlite(): Promise<Instance> {
  if (import.meta.server) {
    throw createError({
      statusCode: 500,
      message:
        '[nuxt-pglite] `usePGlite()` from `#pglite/app` runs in the browser only: call it in a `.client.vue` component, `onMounted` or an event handler.',
    })
  }

  return pglite.use()
}
