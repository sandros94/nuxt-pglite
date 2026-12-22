import { useRuntimeConfig } from 'nuxt/server'

import { createPGliteProvider } from '../../core/provider'
import type { PGliteInitScope, PGliteProvider } from '../../core/holder'
import type { PGliteServerInstanceFor } from '../config'
import type { DatabaseHandler } from '../../devtools/commands'
import config, { development, socketDataDir } from '#pglite/server-config'

/**
 * The type of the server instance, as `usePGlite()` returns it: a `PGlite` with the namespaces of the `extensions` in the server's `pglite.config.ts`.
 *
 * @example
 * ```ts
 * import type { PGliteServerInstance } from '#pglite/server'
 *
 * export async function countItems(pg: PGliteServerInstance) {
 *   return (await pg.query('SELECT count(*) FROM items')).rows
 * }
 * ```
 */
export type PGliteServerInstance = PGliteServerInstanceFor<typeof config>

/** The server config with `NUXT_PGLITE_DATA_DIR` applied. */
export function resolveServerConfig(): typeof config {
  const { dataDir } = useRuntimeConfig().pglite
  return dataDir ? { ...config, dataDir } : config
}

function createProvider(): PGliteProvider<PGliteServerInstance> {
  const resolved = resolveServerConfig()

  if (socketDataDir !== undefined && resolved.dataDir === socketDataDir) {
    throw new Error(
      `[nuxt-pglite] The development socket already serves "${socketDataDir}" from the Nuxt process, and PGlite allows one instance per data directory. Connect through the socket URL (\`useRuntimeConfig().pglite.url\`) or give the server instance a different \`dataDir\`.`,
    )
  }

  const hooks = { initScope, runtimeConfig: () => useRuntimeConfig() }
  if (development && !resolved.fs && !resolved.pgDataProxyFs) {
    const managed = development.createServerDatabase(resolved, {
      ...hooks,
      rootDir: development.rootDir,
      dumpURL: development.dumpURL,
      engine: async () => (await import('@electric-sql/pglite')).PGlite,
    })
    database = managed.run
    return managed.provider
  }
  return createPGliteProvider(resolved, hooks)
}

// `node:async_hooks` is optional: runtimes without it skip only this check.
let initialising:
  | { run<R>(store: true, fn: () => Promise<R>): Promise<R>; getStore(): true | undefined }
  | undefined

const initScope: PGliteInitScope = {
  async run(fn) {
    initialising ??= await import('node:async_hooks')
      .then(({ AsyncLocalStorage }) => new AsyncLocalStorage<true>())
      .catch(() => undefined)
    return initialising ? initialising.run(true, fn) : fn()
  },
  active: () => initialising?.getStore() === true,
}

let provider: PGliteProvider<PGliteServerInstance> | undefined
let database: DatabaseHandler | undefined

/** Resolves the same owner as usePGlite without opening its selected database. */
export function serverDatabase() {
  provider ??= createProvider()
  return database
}

/**
 * The provider behind `usePGlite()` on the server. Nitro closes it on shutdown. Use `instance` to check for an open instance without creating one, and `close()` to close it early.
 *
 * @example
 * ```ts
 * import { pglite } from '#pglite/server'
 *
 * export default defineEventHandler(() => ({ open: pglite.instance !== undefined }))
 * ```
 */
export const pglite: PGliteProvider<PGliteServerInstance> = {
  // Created on first use: runtime config is not readable while the server bundle is evaluated. `async`, so a refusal to create it rejects as every other failure does.
  use: async () => (provider ??= createProvider()).use(),
  get instance() {
    return provider?.instance
  },
  close: () => provider?.close() ?? Promise.resolve(),
}

/**
 * Returns the server's PGlite instance, creating it and running `init` on the first call. Its type carries the `extensions` of `pglite.config.ts` in the server directory. Auto-imported in Nitro, also available from `#pglite/server`.
 *
 * It rejects in two cases:
 *
 * - When called from inside `init`: use the `pg` that `init` receives.
 * - When the development socket already serves the same `dataDir`: connect through `useRuntimeConfig().pglite.url`, or give the server instance another `dataDir`.
 *
 * @example
 * ```ts
 * // server/api/items.get.ts
 * export default defineEventHandler(async () => {
 *   const pg = await usePGlite()
 *   const { rows } = await pg.query<{ id: number; name: string }>('SELECT id, name FROM items')
 *   return rows
 * })
 * ```
 */
export function usePGlite(): Promise<PGliteServerInstance> {
  return pglite.use()
}
