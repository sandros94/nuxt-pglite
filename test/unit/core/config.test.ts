import { MemoryFS } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { live } from '@electric-sql/pglite/live'
import { describe, expect, expectTypeOf, it } from 'vitest'

import {
  definePGliteAppConfig,
  definePGliteServerConfig,
  resolveEnvConfig,
  resolvePGliteAppConfig,
  resolvePGliteServerConfig,
} from '../../../src/runtime/core'
import type {
  PGliteAppConfig,
  PGliteAppInstanceFor,
  PGliteAppMainThreadInstanceFor,
  PGliteAppWorkerInstanceFor,
  PGliteHookContext,
  PGliteServerConfig,
} from '../../../src/runtime/core'

const init = () => {}
const seed = () => {}

describe('definePGliteServerConfig', () => {
  it('returns the config as it is', () => {
    const config = { init, $development: { init: seed } }

    expect(definePGliteServerConfig(config)).toBe(config)
  })

  it('types the instance of every hook from the extensions, overrides included', () => {
    definePGliteServerConfig({
      extensions: { live },
      init: (pg, context) => {
        expectTypeOf(pg.live).not.toBeAny()
        expectTypeOf(context).toEqualTypeOf<PGliteHookContext>()
        // @ts-expect-error -- a worker instance is the browser's
        expectTypeOf(pg.isLeader).toBeBoolean()
      },
      $development: {
        init: (pg) => {
          expectTypeOf(pg.live).not.toBeAny()
        },
        devtoolsActions: [{ id: 'live', label: 'Live', run: ({ pg }) => pg.live }],
      },
    })
  })

  it('takes what holds something to import, and no plain value', () => {
    const imported: PGliteServerConfig = {
      fs: new MemoryFS(),
      parsers: { 20: (value) => BigInt(value) },
      $production: { loadDataDir: new Blob() },
    }
    const plain: PGliteServerConfig = {
      // @ts-expect-error -- a plain value is passed where the instance is created
      dataDir: 'memory://',
    }
    const override: PGliteServerConfig = {
      // @ts-expect-error -- in an override too
      $development: { relaxedDurability: true },
    }
    const tested: PGliteServerConfig = {
      // @ts-expect-error -- a test passes its own to `createTestDatabase()`
      $test: {},
    }

    expectTypeOf([imported, plain, override, tested]).toEqualTypeOf<PGliteServerConfig[]>()
  })
})

describe('definePGliteAppConfig', () => {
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

    expectTypeOf<PGliteAppWorkerInstanceFor<Config>>().toHaveProperty('isLeader')
    expectTypeOf<PGliteAppWorkerInstanceFor<Config>>().not.toHaveProperty('live')
    expectTypeOf<PGliteAppMainThreadInstanceFor<Config>>().toHaveProperty('live')
    expectTypeOf<PGliteAppMainThreadInstanceFor<Config>>().not.toHaveProperty('isLeader')
    expectTypeOf<PGliteAppInstanceFor<Config>>().toEqualTypeOf<PGliteAppWorkerInstanceFor<Config>>()
  })

  it('keeps out what cannot be posted to the worker, and every plain value', () => {
    const parsed: PGliteAppConfig = {
      // @ts-expect-error -- a function is not posted to a worker
      parsers: { 20: (value: string) => BigInt(value) },
    }
    const serialized: PGliteAppConfig = {
      // @ts-expect-error -- nor is this one
      serializers: { 20: (value: bigint) => String(value) },
    }
    const stored: PGliteAppConfig = {
      // @ts-expect-error -- a filesystem loses its methods: the worker picks one from `dataDir`
      fs: new MemoryFS(),
    }
    const logged: PGliteAppConfig = {
      // @ts-expect-error -- nor is a callback
      onStdout: () => true,
    }
    const failed: PGliteAppConfig = {
      // @ts-expect-error -- nor is this one
      onStderr: () => true,
    }
    const plain: PGliteAppConfig = {
      // @ts-expect-error -- a plain value is set in `nuxt.config`
      dataDir: 'idb://app',
    }
    const named: PGliteAppConfig = {
      // @ts-expect-error -- so is the worker's `id`
      id: 'tab',
    }

    expectTypeOf([parsed, serialized, stored, logged, failed, plain, named]).toEqualTypeOf<
      PGliteAppConfig[]
    >()
  })
})

describe('resolveEnvConfig', () => {
  const config = { init, $development: { init: seed }, $production: { dispose: seed } }

  it('applies the override `dev` selects and drops both keys', () => {
    expect(resolveEnvConfig(config, { dev: true })).toEqual({ init: seed })
    expect(resolveEnvConfig(config, { dev: false })).toEqual({ init, dispose: seed })
  })

  it('applies no override without an environment', () => {
    expect(resolveEnvConfig(config)).toEqual({ init })
  })

  it('leaves a config without overrides as it is', () => {
    expect(resolveEnvConfig({ init }, { dev: true })).toEqual({ init })
  })
})

describe('resolvePGliteServerConfig', () => {
  const config = definePGliteServerConfig({
    extensions: { live },
    init,
    $development: { init: seed },
    $production: { dispose: seed },
  })

  it('puts the plain options under the config, with the override `dev` selects', () => {
    const options = { dataDir: '.data/pglite', relaxedDurability: true }

    const development = resolvePGliteServerConfig(config, { options, dev: true })
    const production = resolvePGliteServerConfig(config, { options, dev: false })

    expect(development).toEqual({ ...options, extensions: { live }, init: seed })
    expect(production).toEqual({ ...options, extensions: { live }, init, dispose: seed })
    expectTypeOf(development.dataDir).toEqualTypeOf<string | undefined>()
    expectTypeOf(development.extensions).toEqualTypeOf<{ live: typeof live } | undefined>()
  })

  it('applies no override without `dev`', () => {
    expect(resolvePGliteServerConfig(config)).toEqual({ extensions: { live }, init })
  })

  it("replaces `extensions` with the override's, which may load more", () => {
    const extended = definePGliteServerConfig({
      extensions: { citext },
      $development: { extensions: { citext, live } },
    })

    expect(resolvePGliteServerConfig(extended, { dev: true }).extensions).toEqual({ citext, live })
    expect(resolvePGliteServerConfig(extended, { dev: false }).extensions).toEqual({ citext })
  })

  it('resolves no config at all to the options', () => {
    expect(resolvePGliteServerConfig(undefined, { options: { dataDir: 'memory://' } })).toEqual({
      dataDir: 'memory://',
    })
  })
})

describe('resolvePGliteAppConfig', () => {
  const config = definePGliteAppConfig({
    extensions: { citext },
    mainThreadExtensions: { live },
    $development: { init: seed },
  })

  it('puts the plain options under the config, with the override `dev` selects', () => {
    const options = { dataDir: 'idb://app', id: 'tab' }

    const development = resolvePGliteAppConfig(config, { options, dev: true })

    expect(development).toEqual({
      ...options,
      extensions: { citext },
      mainThreadExtensions: { live },
      init: seed,
    })
    expect(resolvePGliteAppConfig(config, { options })).toEqual({
      ...options,
      extensions: { citext },
      mainThreadExtensions: { live },
    })
    expectTypeOf(development.mainThreadExtensions).toEqualTypeOf<
      { live: typeof live } | undefined
    >()
  })
})
