import type { Extensions } from '@electric-sql/pglite'

import { createHookContext } from './config'
import type { PGliteInstanceFor, PGliteRuntimeConfig, ResolvedPGliteServerConfig } from './config'
import { createInstanceProvider } from './holder'
import type { Closable, InitScope, PGliteProvider, PGliteProviderOptions } from './holder'
import { createPGlite } from './instance'

/** Options of `createPGliteProvider()` when it takes an instance config. */
export interface PGliteProviderConfigOptions {
  /** Makes `use()` and `close()` reject when called from inside `init`. See {@link InitScope}. */
  initScope?: InitScope
  /**
   * Returns what `init` and `dispose` receive as `runtimeConfig`. Called each
   * time a hook reads it. Without it, a hook that reads `runtimeConfig`
   * throws.
   */
  runtimeConfig?: () => PGliteRuntimeConfig
}

/**
 * Creates a provider that holds one PGlite instance, created on the first
 * `use()`. PGlite opens a data directory from one instance only, so share
 * one provider per data directory.
 *
 * - Pass a server instance config to create the instance with
 *   `PGlite.create()`, running its `init` and `dispose`. The provider first
 *   creates the missing parent directories of an on-disk `dataDir`.
 * - Pass `{ create, init?, dispose? }` to create the instance yourself.
 *
 * @example
 * ```ts
 * import { createPGliteProvider, resolvePGliteServerConfig } from 'nuxt-pglite/core'
 *
 * import config from './server/pglite.config'
 *
 * const pglite = createPGliteProvider(
 *   resolvePGliteServerConfig(config, { options: { dataDir: '.data/pglite' } }),
 *   { runtimeConfig: () => ({ greeting: 'hello' }) },
 * )
 *
 * const pg = await pglite.use()
 * await pg.query('SELECT 1')
 * await pglite.close()
 * ```
 *
 * @example
 * ```ts
 * import { PGlite } from '@electric-sql/pglite'
 * import { createPGliteProvider } from 'nuxt-pglite/core'
 *
 * const pglite = createPGliteProvider({
 *   create: () => PGlite.create({ dataDir: 'memory://' }),
 *   init: (pg) => pg.exec('CREATE TABLE items (id serial PRIMARY KEY)'),
 * })
 * ```
 */
export function createPGliteProvider<E extends Extensions = {}>(
  config: ResolvedPGliteServerConfig<E>,
  options?: PGliteProviderConfigOptions,
): PGliteProvider<PGliteInstanceFor<ResolvedPGliteServerConfig<E>>>
export function createPGliteProvider<T extends Closable>(
  options: PGliteProviderOptions<T>,
): PGliteProvider<T>
export function createPGliteProvider(
  input: ResolvedPGliteServerConfig | PGliteProviderOptions<Closable>,
  options: PGliteProviderConfigOptions = {},
): PGliteProvider<Closable> {
  return 'create' in input
    ? createInstanceProvider(input)
    : createInstanceProvider(fromConfig(input, options))
}

function fromConfig<E extends Extensions>(
  config: ResolvedPGliteServerConfig<E>,
  { initScope, runtimeConfig }: PGliteProviderConfigOptions,
): PGliteProviderOptions<PGliteInstanceFor<ResolvedPGliteServerConfig<E>>> {
  const { init, dispose } = config
  const context = createHookContext(runtimeConfig)
  return {
    create: async () => {
      // Dynamic: importing `nuxt-pglite/core` must not load the engine, an optional peer.
      const { PGlite } = await import('@electric-sql/pglite')
      return createPGlite(PGlite, config)
    },
    init: init && ((pg) => init(pg, context)),
    dispose: dispose && ((pg) => dispose(pg, context)),
    initScope,
  }
}
