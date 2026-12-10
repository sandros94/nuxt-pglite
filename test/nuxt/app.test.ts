import { describe, expect, it } from 'vitest'

import config from '#pglite/app-config'

describe('unit environment: module in the app fixture', () => {
  it('applies no development override to the app config', () => {
    expect(config.init).toBeTypeOf('function')
    expect(config.devtoolsActions).toBeUndefined()
  })
})
