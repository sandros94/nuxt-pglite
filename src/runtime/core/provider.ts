import type { Extensions } from '@electric-sql/pglite'

import type { PGliteInstanceFor, ResolvedPGliteServerConfig } from './config'
import { createInstanceProvider } from './holder'
import type {
  Closable,
  PGliteProvider,
  PGliteProviderConfigOptions,
  PGliteProviderOptions,
} from './holder'
import { createPGlite } from './instance'

/**
 * Creates a provider that holds one PGlite instance, created on the first
 * `use()`. PGlite opens a data directory from one instance only, so share
 * one provider per data directory.
 *
 * - Pass a server instance config to create the instance with
 *   `PGlite.create()`, running its `init` and `dispose`. The provider first
 *   creates the missing parent directories of an on-disk `dataDir`.
 * - Pass `{ create, init?, dispose? }` to create the instance yourself, with
 *   `runtimeConfig` and `initScope` next to them.
 *
 * Either way, `init` and `dispose` receive the instance and a context that
 * holds `runtimeConfig`.
 *
 * @example
 * ```ts
 * import { createPGliteProvider, resolvePGliteConfig } from 'nuxt-pglite/core'
 *
 * import config from './server/pglite.config'
 *
 * const pglite = createPGliteProvider(
 *   resolvePGliteConfig(config, { options: { dataDir: '.data/pglite' } }),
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
  options: PGliteProviderConfigOptions,
): PGliteProviderOptions<PGliteInstanceFor<ResolvedPGliteServerConfig<E>>> {
  return {
    ...options,
    create: async () => {
      // Dynamic: importing `nuxt-pglite/core` must not load the engine, an optional peer.
      const { PGlite } = await import('@electric-sql/pglite')
      return createPGlite(PGlite, config)
    },
    init: config.init,
    dispose: config.dispose,
  }
}
