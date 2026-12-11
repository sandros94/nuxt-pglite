import { describe, expect, expectTypeOf, it } from 'vitest'

import type { definePGliteConfig } from '../../../src/runtime/core'
import { definePGliteServerConfig } from '../../../src/runtime/server/config'

describe('definePGliteServerConfig', () => {
  it("returns the config as it is, typed as core types a `PGlite` instance's", () => {
    const config = { init: () => {}, $development: { init: () => {} } }

    expect(definePGliteServerConfig(config)).toBe(config)
    expectTypeOf(definePGliteServerConfig).toEqualTypeOf<typeof definePGliteConfig>()
  })
})
