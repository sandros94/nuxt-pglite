import { describe, expect, expectTypeOf, it, vi } from 'vitest'

import { usePGlite } from '../../../src/runtime/server'
import type { PGliteServerInstance } from '../../../src/runtime/server'

vi.mock('nuxt/server', () => ({
  useRuntimeConfig: () => ({ pglite: {} }),
}))

vi.mock('#pglite/server-config', () => ({
  default: { dataDir: '/srv/app/.data/pglite' },
  socketDataDir: '/srv/app/.data/pglite',
}))

describe('usePGlite', () => {
  it('rejects when the development socket already serves the data directory', async () => {
    const using = Promise.resolve().then(() => usePGlite())

    await expect(using).rejects.toThrow(
      '[nuxt-pglite] The development socket already serves "/srv/app/.data/pglite" from the Nuxt process',
    )
    expect(() => usePGlite().catch(() => {})).not.toThrow()
    expectTypeOf(usePGlite).returns.resolves.toEqualTypeOf<PGliteServerInstance>()
  })
})
