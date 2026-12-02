import type { Extensions } from '@electric-sql/pglite'

import type { PGliteConfig, PGliteInstanceFor } from './config'
import { createInstanceProvider } from './holder'
import type { Closable, InitScope, PGliteProvider, PGliteProviderOptions } from './holder'

/**
 * A provider for a single lazily created instance. Takes a config, which
 * creates the instance with `PGlite.create()`, or the lower-level
 * `{ create, init, dispose }` shape for instances created otherwise.
 */
export function createPGliteProvider<E extends Extensions = {}>(
  config: PGliteConfig<E>,
  options?: { initScope?: InitScope },
): PGliteProvider<PGliteInstanceFor<PGliteConfig<E>>>
export function createPGliteProvider<T extends Closable>(
  options: PGliteProviderOptions<T>,
): PGliteProvider<T>
export function createPGliteProvider(
  input: PGliteConfig | PGliteProviderOptions<Closable>,
  options: { initScope?: InitScope } = {},
): PGliteProvider<Closable> {
  return 'create' in input
    ? createInstanceProvider(input)
    : createInstanceProvider(fromConfig(input, options))
}

function fromConfig<E extends Extensions>(
  config: PGliteConfig<E>,
  { initScope }: { initScope?: InitScope },
): PGliteProviderOptions<PGliteInstanceFor<PGliteConfig<E>>> {
  return {
    create: async () => {
      // Deferred so that merely holding a config does not load the engine.
      const { PGlite } = await import('@electric-sql/pglite')
      // `init` and `dispose` ride along unused: PGlite only reads the options it knows.
      return PGlite.create(config)
    },
    init: config.init,
    dispose: config.dispose,
    initScope,
  }
}
