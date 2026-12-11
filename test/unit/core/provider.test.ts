import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MemoryFS, PGlite } from '@electric-sql/pglite'
import { live } from '@electric-sql/pglite/live'
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

import {
  createPGliteProvider,
  definePGliteServerConfig,
  resolvePGliteConfig,
} from '../../../src/runtime/core'
import type {
  PGliteHookContext,
  PGliteProvider,
  PGliteRuntimeConfig,
} from '../../../src/runtime/core'

interface Fake {
  closed: boolean
  closeCalls: number
  close: () => Promise<void>
}

function fakeInstance(): Fake {
  const fake: Fake = {
    closed: false,
    closeCalls: 0,
    close: async () => {
      fake.closed = true
      fake.closeCalls++
    },
  }
  return fake
}

describe('createPGliteProvider with { create, init }', () => {
  it('creates the instance once and shares it between concurrent callers', async () => {
    const create = vi.fn<() => Promise<Fake>>(async () => fakeInstance())
    const provider = createPGliteProvider({ create })

    expect(provider.instance).toBeUndefined()
    const [a, b] = await Promise.all([provider.use(), provider.use()])
    expect(a).toBe(b)
    expect(await provider.use()).toBe(a)
    expect(create).toHaveBeenCalledTimes(1)
    expect(provider.instance).toBe(a)
  })

  it('runs init once per instance before handing it out', async () => {
    const order: string[] = []
    const provider = createPGliteProvider({
      create: async () => {
        order.push('create')
        return fakeInstance()
      },
      init: async () => {
        order.push('init')
      },
    })

    await Promise.all([provider.use(), provider.use()])
    await provider.use()
    expect(order).toEqual(['create', 'init'])
  })

  it('closes the instance and recreates it on the next use', async () => {
    const create = vi.fn<() => Promise<Fake>>(async () => fakeInstance())
    const provider = createPGliteProvider({ create })

    const first = await provider.use()
    await provider.close()
    expect(first.closeCalls).toBe(1)
    expect(provider.instance).toBeUndefined()

    const second = await provider.use()
    expect(second).not.toBe(first)
    expect(create).toHaveBeenCalledTimes(2)
  })

  it('replaces an instance that was closed behind its back', async () => {
    const create = vi.fn<() => Promise<Fake>>(async () => fakeInstance())
    const provider = createPGliteProvider({ create })

    const first = await provider.use()
    await first.close()
    expect(provider.instance).toBeUndefined()
    expect(await provider.use()).not.toBe(first)
  })

  it('retries after a failed creation', async () => {
    const create = vi
      .fn<() => Promise<Fake>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockImplementation(async () => fakeInstance())
    const provider = createPGliteProvider({ create })

    await expect(provider.use()).rejects.toThrow('boom')
    await expect(provider.use()).resolves.toBeDefined()
    expect(create).toHaveBeenCalledTimes(2)
  })

  it('closes the instance when init fails and retries later', async () => {
    const instances: Fake[] = []
    const init = vi
      .fn<(pg: Fake) => Promise<void>>()
      .mockRejectedValueOnce(new Error('init failed'))
    const provider = createPGliteProvider({
      create: async () => {
        const fake = fakeInstance()
        instances.push(fake)
        return fake
      },
      init,
    })

    await expect(provider.use()).rejects.toThrow('init failed')
    expect(instances[0]?.closeCalls).toBe(1)
    expect(await provider.use()).toBe(instances[1])
  })

  it('close() waits for a creation in flight', async () => {
    const provider = createPGliteProvider({ create: async () => fakeInstance() })

    const creating = provider.use()
    await provider.close()
    expect((await creating).closed).toBe(true)
    expect(provider.instance).toBeUndefined()
  })

  it('close() waits for the creation that replaces an instance closed behind its back', async () => {
    const dispose = vi.fn<(pg: Fake) => void>()
    const provider = createPGliteProvider({ create: async () => fakeInstance(), dispose })

    const first = await provider.use()
    await first.close()
    const creating = provider.use()
    await provider.close()

    const second = await creating
    expect(second.closed).toBe(true)
    expect(dispose).toHaveBeenCalledExactlyOnceWith(second, expect.anything())
    expect(provider.instance).toBeUndefined()
  })
})

describe('createPGliteProvider with a config', () => {
  it('creates a PGlite instance typed with the configured extensions', async () => {
    let disposed = false
    const config = definePGliteServerConfig({
      extensions: { live },
      init: async (pg) => {
        expectTypeOf(pg).toHaveProperty('live')
        await pg.exec('CREATE TABLE t (id int)')
      },
      dispose: async (pg) => {
        disposed = !pg.closed
      },
    })
    const provider = createPGliteProvider(
      resolvePGliteConfig(config, { options: { dataDir: 'memory://' } }),
    )

    const pg = await provider.use()
    expectTypeOf(pg).toHaveProperty('live')
    expect(pg).toBeInstanceOf(PGlite)
    expect((await pg.query('SELECT count(*)::int AS n FROM t')).rows).toEqual([{ n: 0 }])

    await provider.close()
    expect(disposed).toBe(true)
    expect(pg.closed).toBe(true)
  })

  describe('with a `dataDir` on disk', () => {
    let directory: string

    beforeEach(async () => {
      directory = await mkdtemp(join(tmpdir(), 'nuxt-pglite-provider-'))
    })

    afterEach(async () => {
      await rm(directory, { recursive: true, force: true })
    })

    it('creates the missing parents of a `file://` one, where PGlite opens it', async () => {
      const provider = createPGliteProvider({
        dataDir: `file://${join(directory, 'missing', 'nested', 'pglite')}`,
      })

      const pg = await provider.use()

      expect((await pg.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }])
      await provider.close()
    })

    it('leaves the disk alone when a custom `fs` takes the place of `dataDir`', async () => {
      const provider = createPGliteProvider({
        dataDir: join(directory, 'unused', 'pglite'),
        fs: new MemoryFS(),
      })

      await provider.use()

      await expect(access(join(directory, 'unused'))).rejects.toThrow(/ENOENT/)
      await provider.close()
    })
  })
})

describe('createPGliteProvider hook context', () => {
  interface Hooks {
    init?: (pg: unknown, context: PGliteHookContext) => unknown
    dispose?: (pg: unknown, context: PGliteHookContext) => unknown
  }
  type Provide = (
    hooks: Hooks,
    runtimeConfig?: () => PGliteRuntimeConfig,
  ) => PGliteProvider<PGliteClosable>
  type PGliteClosable = Pick<Fake, 'closed' | 'close'>

  const forms: { form: string; provide: Provide }[] = [
    {
      form: 'a config',
      provide: (hooks, runtimeConfig) =>
        createPGliteProvider({ dataDir: 'memory://', ...hooks }, { runtimeConfig }),
    },
    {
      form: '{ create }',
      provide: (hooks, runtimeConfig) =>
        createPGliteProvider({ create: async () => fakeInstance(), ...hooks, runtimeConfig }),
    },
  ]

  it.each(forms)(
    'hands the hooks of $form the runtime config as it is when each runs',
    async ({ provide }) => {
      const seen: unknown[] = []
      let stage = 'starting'
      const provider = provide(
        {
          init: (_pg, { runtimeConfig }) => {
            seen.push(runtimeConfig)
          },
          dispose: (_pg, { runtimeConfig }) => {
            seen.push(runtimeConfig)
          },
        },
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- typed as a Nuxt app's here, where the module's own types are in reach
        () => ({ stage }) as object as PGliteRuntimeConfig,
      )

      await provider.use()
      stage = 'stopping'
      await provider.close()
      expect(seen).toEqual([{ stage: 'starting' }, { stage: 'stopping' }])
    },
  )

  it.each(forms)(
    'fails a hook of $form that reads a runtime config nothing provides',
    async ({ provide }) => {
      const provider = provide({ init: (_pg, { runtimeConfig }) => runtimeConfig })

      await expect(provider.use()).rejects.toThrow(/A hook read `runtimeConfig`/)
    },
  )
})

describe('createPGliteProvider edge cases', () => {
  it('fails fast when use() is called from init() through an init scope', async () => {
    let active = false
    const provider = createPGliteProvider({
      create: async () => fakeInstance(),
      init: async () => {
        await provider.use()
      },
      initScope: {
        run: async <R>(fn: () => Promise<R>) => {
          active = true
          try {
            return await fn()
          } finally {
            active = false
          }
        },
        active: () => active,
      },
    })

    await expect(provider.use()).rejects.toThrow('still initialising')
  })

  it('fails fast when close() is called from init() through an init scope', async () => {
    let active = false
    const provider = createPGliteProvider({
      create: async () => fakeInstance(),
      init: async () => {
        await provider.close()
      },
      initScope: {
        run: async <R>(fn: () => Promise<R>) => {
          active = true
          try {
            return await fn()
          } finally {
            active = false
          }
        },
        active: () => active,
      },
    })

    const using = Promise.race([
      provider.use(),
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error('never settled')), 200)),
    ])

    await expect(using).rejects.toThrow(
      '[nuxt-pglite] The instance is still initialising: inside init(), throw to have it closed instead of calling close().',
    )
  })

  it('closes the instance even when dispose throws', async () => {
    const provider = createPGliteProvider({
      create: async () => fakeInstance(),
      dispose: async () => {
        throw new Error('dispose failed')
      },
    })
    const pg = await provider.use()

    await expect(provider.close()).rejects.toThrow('dispose failed')
    expect(pg.closed).toBe(true)
    expect(provider.instance).toBeUndefined()
  })

  it('does not hand out an instance that is being closed', async () => {
    const provider = createPGliteProvider({
      create: async () => fakeInstance(),
      dispose: () => new Promise((resolve) => setTimeout(resolve, 30)),
    })
    const first = await provider.use()

    const closing = provider.close()
    const second = await provider.use()
    await closing

    expect(second).not.toBe(first)
    expect(second.closed).toBe(false)
  })

  it('creates a new instance for a use() that waited on a close whose dispose throws', async () => {
    const provider = createPGliteProvider({
      create: async () => fakeInstance(),
      dispose: async () => {
        throw new Error('dispose failed')
      },
    })
    const first = await provider.use()

    const closing = provider.close()
    const second = provider.use()

    await expect(closing).rejects.toThrow('dispose failed')
    expect(await second).not.toBe(first)
  })

  it('rejects with the error of init when closing the instance fails too', async () => {
    const provider = createPGliteProvider({
      create: async () => ({
        closed: false,
        close: async () => {
          throw new Error('close failed')
        },
      }),
      init: () => {
        throw new Error('init failed')
      },
    })

    await expect(provider.use()).rejects.toThrow('init failed')
  })
})
