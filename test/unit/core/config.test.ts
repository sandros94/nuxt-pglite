import { MemoryFS } from '@electric-sql/pglite'
import type { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { live } from '@electric-sql/pglite/live'
import { describe, expect, expectTypeOf, it } from 'vitest'

import { definePGliteConfig, resolvePGliteConfig } from '../../../src/runtime/core'
import type {
  PGliteConfig,
  PGliteHookContext,
  PGliteWorkerConfig,
  PGliteWorkerInstanceFor,
  ResolvedPGliteWorkerConfig,
} from '../../../src/runtime/core'

const init = () => {}
const seed = () => {}

describe('definePGliteConfig', () => {
  it('returns the config as it is', () => {
    const config = { init, $development: { init: seed } }

    expect(definePGliteConfig(config)).toBe(config)
  })

  it('types the instance of every hook from the extensions, overrides included', () => {
    definePGliteConfig({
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
    const imported: PGliteConfig = {
      fs: new MemoryFS(),
      parsers: { 20: (value) => BigInt(value) },
      $production: { loadDataDir: new Blob() },
    }
    const plain: PGliteConfig = {
      // @ts-expect-error -- a plain value is passed where the instance is created
      dataDir: 'memory://',
    }
    const override: PGliteConfig = {
      // @ts-expect-error -- in an override too
      $development: { relaxedDurability: true },
    }
    const tested: PGliteConfig = {
      // @ts-expect-error -- a test passes its own to `createTestDatabase()`
      $test: {},
    }

    expectTypeOf([imported, plain, override, tested]).toEqualTypeOf<PGliteConfig[]>()
  })
})

describe('PGliteWorkerConfig', () => {
  it('types the instance of every hook from `mainThreadExtensions`, overrides included', () => {
    const config = {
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
    } satisfies PGliteWorkerConfig<{ citext: typeof citext }, { live: typeof live }>
    type Config = typeof config

    expectTypeOf<PGliteWorkerInstanceFor<Config>>().toHaveProperty('isLeader')
    expectTypeOf<PGliteWorkerInstanceFor<Config>>().not.toHaveProperty('citext')
  })

  it('hands its hooks the instance its host states', () => {
    const config: PGliteWorkerConfig<{}, {}, PGlite> = {
      init: (pg) => {
        expectTypeOf(pg).toEqualTypeOf<PGlite>()
      },
      devtoolsActions: [{ id: 'tab', label: 'Tab', run: ({ pg }) => pg.dataDir }],
    }

    expectTypeOf(resolvePGliteConfig(config).dispose).parameter(0).toEqualTypeOf<PGlite>()
  })

  it('keeps out what cannot be posted to the worker, and every plain value', () => {
    const parsed: PGliteWorkerConfig = {
      // @ts-expect-error -- a function is not posted to a worker
      parsers: { 20: (value: string) => BigInt(value) },
    }
    const serialized: PGliteWorkerConfig = {
      // @ts-expect-error -- nor is this one
      serializers: { 20: (value: bigint) => String(value) },
    }
    const stored: PGliteWorkerConfig = {
      // @ts-expect-error -- a filesystem loses its methods: the worker picks one from `dataDir`
      fs: new MemoryFS(),
    }
    const logged: PGliteWorkerConfig = {
      // @ts-expect-error -- nor is a callback
      onStdout: () => true,
    }
    const failed: PGliteWorkerConfig = {
      // @ts-expect-error -- nor is this one
      onStderr: () => true,
    }
    const plain: PGliteWorkerConfig = {
      // @ts-expect-error -- a plain value is passed where the instance is created
      dataDir: 'idb://app',
    }
    const named: PGliteWorkerConfig = {
      // @ts-expect-error -- so is the worker's `id`
      id: 'tab',
    }

    expectTypeOf([parsed, serialized, stored, logged, failed, plain, named]).toEqualTypeOf<
      PGliteWorkerConfig[]
    >()
  })
})

describe('resolvePGliteConfig', () => {
  const config = definePGliteConfig({
    extensions: { live },
    init,
    $development: { init: seed },
    $production: { dispose: seed },
  })

  it('puts the plain options under the config, with the override `dev` selects', () => {
    const options = { dataDir: '.data/pglite', relaxedDurability: true }
    const declared: PGliteConfig = { init }

    const development = resolvePGliteConfig(config, { options, dev: true })
    const production = resolvePGliteConfig(config, { options, dev: false })

    expect(development).toEqual({ ...options, extensions: { live }, init: seed })
    expect(production).toEqual({ ...options, extensions: { live }, init, dispose: seed })
    expectTypeOf(development.dataDir).toEqualTypeOf<string | undefined>()
    expectTypeOf(development.extensions).toEqualTypeOf<{ live: typeof live } | undefined>()

    // @ts-expect-error -- `id` is an option of a worker instance
    resolvePGliteConfig(config, { options: { id: 'tab' } })
    // @ts-expect-error -- also for a config declared without the helper
    resolvePGliteConfig(declared, { options: { id: 'tab' } })
  })

  it('applies no override without `dev`', () => {
    expect(resolvePGliteConfig(config)).toEqual({ extensions: { live }, init })
  })

  it('leaves a config without overrides as it is', () => {
    expect(resolvePGliteConfig({ init }, { dev: true })).toEqual({ init })
  })

  it("replaces `extensions` with the override's, which may load more", () => {
    const extended = definePGliteConfig({
      extensions: { citext },
      $development: { extensions: { citext, live } },
    })

    expect(resolvePGliteConfig(extended, { dev: true }).extensions).toEqual({ citext, live })
    expect(resolvePGliteConfig(extended, { dev: false }).extensions).toEqual({ citext })
  })

  it('resolves no config at all to the options', () => {
    expect(resolvePGliteConfig(undefined, { options: { dataDir: 'memory://' } })).toEqual({
      dataDir: 'memory://',
    })
  })

  describe('with the config of a worker instance', () => {
    const workerConfig: PGliteWorkerConfig<{ citext: typeof citext }, { live: typeof live }> = {
      extensions: { citext },
      mainThreadExtensions: { live },
      $development: { init: seed },
    }

    it('puts the plain options under the config, with the override `dev` selects', () => {
      const options = { dataDir: 'idb://app', id: 'tab' }

      const development = resolvePGliteConfig(workerConfig, { options, dev: true })

      expect(development).toEqual({
        ...options,
        extensions: { citext },
        mainThreadExtensions: { live },
        init: seed,
      })
      expect(resolvePGliteConfig(workerConfig, { options })).toEqual({
        ...options,
        extensions: { citext },
        mainThreadExtensions: { live },
      })
      expectTypeOf(development.mainThreadExtensions).toEqualTypeOf<
        { live: typeof live } | undefined
      >()
    })

    it('hands the hooks of a config written in the call the instance it creates', () => {
      const resolved = resolvePGliteConfig({
        mainThreadExtensions: { live },
        init: (pg) => {
          expectTypeOf(pg.live).not.toBeAny()
        },
        devtoolsActions: [{ id: 'live', label: 'Live', run: ({ pg }) => pg.live }],
      })

      expect(resolved.mainThreadExtensions).toEqual({ live })
      expectTypeOf(resolved).toEqualTypeOf<ResolvedPGliteWorkerConfig<{}, { live: typeof live }>>()
    })
  })
})
