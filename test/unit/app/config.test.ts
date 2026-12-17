import { citext } from '@electric-sql/pglite/contrib/citext'
import { live } from '@electric-sql/pglite/live'
import { describe, expect, expectTypeOf, it } from 'vitest'

import { definePGliteAppConfig } from '../../../src/runtime/app/config'
import type {
  MainThreadInstanceFor,
  PGliteAppAction,
  PGliteAppInstanceFor,
} from '../../../src/runtime/app/config'
import type { PGliteHookContext, PGliteWorkerInstanceFor } from '../../../src/runtime/core'

describe('definePGliteAppConfig', () => {
  it('returns the config as it is', () => {
    const config = { init: () => {}, $development: { init: () => {} } }

    expect(definePGliteAppConfig(config)).toBe(config)
  })

  it('types the instance from `mainThreadExtensions`, overrides included', () => {
    definePGliteAppConfig({
      extensions: { citext },
      mainThreadExtensions: { live },
      init: (pg, context) => {
        expectTypeOf(pg.live).not.toBeAny()
        expectTypeOf(pg.isLeader).toBeBoolean()
        expectTypeOf(context).toEqualTypeOf<PGliteHookContext>()
      },
      $development: {
        devtoolsActions: [{ id: 'live', label: 'Live', run: ({ pg }) => pg.live }],
      },
    })
  })

  it('types the instance by where it runs: the worker, unless `NuxtPGlite.App` says otherwise', () => {
    const config = definePGliteAppConfig({ extensions: { live }, mainThreadExtensions: {} })
    type Config = typeof config

    expectTypeOf<MainThreadInstanceFor<Config>>().toHaveProperty('live')
    expectTypeOf<MainThreadInstanceFor<Config>>().not.toHaveProperty('isLeader')
    expectTypeOf<PGliteAppInstanceFor<Config>>().toEqualTypeOf<PGliteWorkerInstanceFor<Config>>()
  })
})

describe('PGliteAppAction', () => {
  it('takes the type parameters of the config, in its order', () => {
    const action: PGliteAppAction<{ citext: typeof citext }, { live: typeof live }> = {
      id: 'live',
      label: 'Live',
      run: ({ pg }) => {
        expectTypeOf(pg.live).not.toBeAny()
      },
    }

    definePGliteAppConfig({
      extensions: { citext },
      mainThreadExtensions: { live },
      devtoolsActions: [action],
    })
  })
})
