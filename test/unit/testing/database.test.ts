import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { MemoryFS, PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { Client } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'

import { definePGliteConfig, resolvePGliteConfig } from '../../../src/runtime/core/config'
import { createTestDatabase, loadPGliteConfig } from '../../../src/runtime/testing'
import type { TestDatabase } from '../../../src/runtime/testing'
import { loadNuxtTestOptions } from '../../../src/runtime/testing/nuxt'
import { definePGliteGlobalSetup } from '../../../src/runtime/testing/vitest'

const config = definePGliteConfig({
  extensions: { citext },
  init: async (pg) => {
    await pg.exec('CREATE EXTENSION IF NOT EXISTS citext')
    await pg.exec('CREATE TABLE items (name citext NOT NULL)')
  },
})

async function names(db: TestDatabase): Promise<string[]> {
  const { rows } = await db.pg.query<{ name: string }>('SELECT name FROM items ORDER BY name')
  return rows.map((row) => row.name)
}

async function queryOver(url: string, sql: string): Promise<unknown[]> {
  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    return (await client.query(sql)).rows
  } finally {
    await client.end()
  }
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  if (!address || typeof address === 'string') {
    throw new Error('Expected a TCP address')
  }
  return address.port
}

/** Stands in for the instance where a test is about what reaches PGlite, not about what PGlite does with it. */
function standInForPGlite() {
  const exec = vi.fn<(sql: string) => Promise<void>>(async () => {})
  const close = vi.fn<() => Promise<void>>(async () => {})
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the hooks under test call `exec` alone, and the test database `close()`
  const pg = { exec, close } as object as PGlite
  const create = vi.spyOn(PGlite, 'create').mockResolvedValue(pg)

  return { create, exec, close }
}

afterEach(() => {
  vi.restoreAllMocks()
})

const fixture = fileURLToPath(new URL('../../fixtures/testing', import.meta.url))

const VARIABLES = ['DATABASE_URL', 'NETLIFY_DB_URL', 'NETLIFY_DB_DRIVER']

describe('createTestDatabase', () => {
  let warn: MockInstance<typeof console.warn>

  beforeEach(() => {
    for (const name of VARIABLES) {
      vi.stubEnv(name, undefined)
    }
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    warn.mockRestore()
  })

  it('creates an in-memory instance from an inline config, init included', async () => {
    const db = await createTestDatabase({ config })
    try {
      await db.pg.query("INSERT INTO items VALUES ('A')")
      // The extension is loaded: citext compares case-insensitively.
      const { rows } = await db.pg.query("SELECT name FROM items WHERE name = 'a'")
      expect(rows).toEqual([{ name: 'A' }])
      expect(db.pg.dataDir).toBe('memory://')
      expect(db.url).toBeUndefined()
      expect(db.env).toEqual({})
    } finally {
      await db.close()
    }
    expect(db.pg.closed).toBe(true)
  })

  it('resolves a relative `dataDir` against `rootDir`, its parents created', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nuxt-pglite-testing-'))
    try {
      const db = await createTestDatabase({ config, rootDir: directory, dataDir: 'a/b/pglite' })
      try {
        await db.pg.query("INSERT INTO items VALUES ('under rootDir')")
        expect(db.pg.dataDir).toBe(join(directory, 'a', 'b', 'pglite'))
      } finally {
        await db.close()
      }
      expect((await stat(join(directory, 'a', 'b', 'pglite'))).isDirectory()).toBe(true)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('forks isolated copies without running init again, and closes with the parent those still open', async () => {
    const init = vi.fn<NonNullable<typeof config.init>>(config.init)
    const db = await createTestDatabase({ config: { ...config, init } })
    try {
      await db.pg.query("INSERT INTO items VALUES ('shared')")
      const fork = await db.fork()
      expect(init).toHaveBeenCalledTimes(1)
      expect(await names(fork)).toEqual(['shared'])

      await Promise.all([
        fork.pg.query("INSERT INTO items VALUES ('fork')"),
        db.pg.query("INSERT INTO items VALUES ('parent')"),
      ])
      const [inFork, inParent] = await Promise.all([names(fork), names(db)])
      expect(inFork).toEqual(['fork', 'shared'])
      expect(inParent).toEqual(['parent', 'shared'])

      const { rows } = await fork.pg.query("SELECT name FROM items WHERE name = 'FORK'")
      expect(rows).toEqual([{ name: 'fork' }])

      await fork.close()
      expect(fork.pg.closed).toBe(true)
      expect(db.pg.closed).toBe(false)

      const stillOpen = await db.fork()
      await db.close()
      expect(stillOpen.pg.closed).toBe(true)
      await expect(db.fork()).rejects.toThrow(/closed/)
    } finally {
      await db.close()
    }
  })

  it('serves the instance over the socket, exports DATABASE_URL while open, and forks once a transaction open there ends', async () => {
    const db = await createTestDatabase({ config, socket: true })
    try {
      expect(db.url).toMatch(/^postgres(ql)?:\/\/.+@127\.0\.0\.1:\d+\//)
      expect(db.env).toEqual({ DATABASE_URL: db.url })
      expect(process.env.DATABASE_URL).toBe(db.url)
      expect(warn).not.toHaveBeenCalled()

      await db.pg.query("INSERT INTO items VALUES ('over the wire')")
      expect(await queryOver(db.url!, 'SELECT name FROM items')).toEqual([
        { name: 'over the wire' },
      ])

      const fork = await db.fork()
      expect(fork.url).toBeDefined()
      expect(fork.url).not.toBe(db.url)
      expect(fork.env).toEqual({ DATABASE_URL: fork.url })
      expect(process.env.DATABASE_URL).toBe(db.url)
      expect(await queryOver(fork.url!, 'SELECT count(*)::int AS n FROM items')).toEqual([{ n: 1 }])

      const client = new Client({ connectionString: db.url })
      await client.connect()
      try {
        await client.query('BEGIN')
        await client.query("INSERT INTO items VALUES ('committed')")

        let forked = false
        const forking = db.fork({ socket: false }).finally(() => {
          forked = true
        })
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(forked).toBe(false)

        await client.query('COMMIT')
        expect(await names(await forking)).toEqual(['committed', 'over the wire'])
      } finally {
        await client.end()
      }
    } finally {
      await db.close()
    }
    expect(process.env.DATABASE_URL).toBeUndefined()
  })

  it('leaves a variable that is already set alone, with a warning', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://elsewhere/db')
    const db = await createTestDatabase({ socket: true })
    try {
      expect(db.env.DATABASE_URL).toBe(db.url)
      expect(process.env.DATABASE_URL).toBe('postgres://elsewhere/db')
      expect(warn).toHaveBeenCalledOnce()
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/`DATABASE_URL`.*`db\.env`/))
    } finally {
      await db.close()
    }
    expect(process.env.DATABASE_URL).toBe('postgres://elsewhere/db')
  })

  it("exports a provider's variables in place of DATABASE_URL", async () => {
    const db = await createTestDatabase({ socket: { provider: 'netlify' } })
    try {
      expect(db.env).toEqual({ NETLIFY_DB_URL: db.url, NETLIFY_DB_DRIVER: 'server' })
      expect(process.env.NETLIFY_DB_URL).toBe(db.url)
      expect(process.env.NETLIFY_DB_DRIVER).toBe('server')
      expect(process.env.DATABASE_URL).toBeUndefined()
    } finally {
      await db.close()
    }
    expect(process.env.NETLIFY_DB_URL).toBeUndefined()
    expect(process.env.NETLIFY_DB_DRIVER).toBeUndefined()
  })

  it('points a Hyperdrive binding at each database without exporting a fork’s URL', async () => {
    const name = 'CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_LibraryDb'
    vi.stubEnv(name, undefined)
    const db = await createTestDatabase({
      socket: { provider: { cloudflare: { hyperdrive: 'LibraryDb' } } },
    })
    try {
      const fork = await db.fork()
      expect(process.env[name]).toBe(db.env[name])
      expect(fork.env[name]).not.toBe(db.env[name])
      for (const instance of [db, fork]) {
        const value = instance.env[name]
        expect.assert(value)
        const connection = new URL(value)
        expect(connection.password).toBe('local')
        connection.password = ''
        expect(connection.href).toBe(instance.url)
      }
    } finally {
      await db.close()
    }
    expect(process.env[name]).toBeUndefined()
  })

  it('treats a variable set to an empty value as unset, and puts it back', async () => {
    vi.stubEnv('DATABASE_URL', '')
    const db = await createTestDatabase({ socket: true })
    try {
      expect(process.env.DATABASE_URL).toBe(db.url)
      expect(warn).not.toHaveBeenCalled()
    } finally {
      await db.close()
    }
    expect(process.env.DATABASE_URL).toBe('')
  })

  it('closes the socket and the instance when an `env` function throws', async () => {
    const port = await freePort()
    const created = vi.fn<(pg: PGlite) => void>()
    await expect(
      createTestDatabase({
        config: { init: created },
        socket: {
          port,
          env: {
            DATABASE_URL: () => {
              throw new Error('no url')
            },
          },
        },
      }),
    ).rejects.toThrow('no url')
    expect(created.mock.calls[0]?.[0]).toMatchObject({ closed: true })
    const server = createServer()
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', resolve)
    })
    await new Promise((resolve) => server.close(resolve))
  })

  it("does not use the config's `fs`, which holds the app's data", async () => {
    const { create } = standInForPGlite()

    await createTestDatabase({ config: { fs: new MemoryFS() } })

    expect(create.mock.calls).toEqual([[{ dataDir: 'memory://' }]])
  })

  it('exports nothing with `exportEnv: false`, so it warns of no variable already set', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://elsewhere/db')
    const db = await createTestDatabase({ socket: true, exportEnv: false })
    try {
      expect(db.env).toEqual({ DATABASE_URL: db.url })
      expect(process.env.DATABASE_URL).toBe('postgres://elsewhere/db')
      expect(warn).not.toHaveBeenCalled()
    } finally {
      await db.close()
    }
  })

  it('closes the instance when init fails', async () => {
    const { close } = standInForPGlite()
    const init = vi.fn<() => void>(() => {
      throw new Error('seed failed')
    })

    await expect(createTestDatabase({ config: { init } })).rejects.toThrow('seed failed')

    expect(close).toHaveBeenCalledOnce()
  })

  it('hands the hooks the `runtimeConfig` it is given', async () => {
    standInForPGlite()
    const seen: unknown[] = []
    const db = await createTestDatabase({
      config: {
        init: (_pg, { runtimeConfig }) => seen.push(runtimeConfig),
        dispose: (_pg, { runtimeConfig }) => seen.push(runtimeConfig),
      },
      runtimeConfig: { seed: 'demo' },
    })
    await db.close()
    expect(seen).toEqual([{ seed: 'demo' }, { seed: 'demo' }])
  })

  it('fails a hook that reads `runtimeConfig` when none is given', async () => {
    standInForPGlite()

    await expect(
      createTestDatabase({
        config: { init: (_pg, { runtimeConfig }) => runtimeConfig },
      }),
    ).rejects.toThrow(/A hook read `runtimeConfig`/)
  })

  it('applies neither override, and the one a resolved config already holds', async () => {
    const overrides = definePGliteConfig({
      init: (pg) => pg.exec('CREATE TABLE base (id int)'),
      $development: { init: (pg) => pg.exec('CREATE TABLE development (id int)') },
      $production: { init: (pg) => pg.exec('CREATE TABLE production (id int)') },
    })

    const { exec } = standInForPGlite()

    await createTestDatabase({ config: overrides })
    await createTestDatabase({ config: resolvePGliteConfig(overrides, { dev: true }) })

    expect(exec.mock.calls).toEqual([
      ['CREATE TABLE base (id int)'],
      ['CREATE TABLE development (id int)'],
    ])
  })

  it('creates the instance with the plain `options`, but for their `dataDir`', async () => {
    const appData = join(fixture, '.data/never-created')
    const { create } = standInForPGlite()

    await createTestDatabase({ options: { dataDir: appData, database: 'template1' } })

    expect(create.mock.calls).toEqual([[{ dataDir: 'memory://', database: 'template1' }]])
    await expect(stat(appData)).rejects.toThrow(/ENOENT/)
  })
})

describe('loadPGliteConfig', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nuxt-pglite-testing-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('loads a file written without importing the helper, overrides included, extension optional', async () => {
    await writeFile(
      join(directory, 'pglite.config.ts'),
      [
        'export default definePGliteServerConfig({',
        "  init: (pg: { exec(sql: string): Promise<unknown> }) => pg.exec('CREATE TABLE base (id int)'),",
        "  $development: { init: () => { throw new Error('not in tests') } },",
        '})',
      ].join('\n'),
    )

    const exec = vi.fn<(sql: string) => Promise<void>>(async () => {})
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the hooks of this file call `exec` alone
    const pg = { exec } as object as PGlite

    const loaded = await loadPGliteConfig(join(directory, 'pglite.config'))
    const withExtension = await loadPGliteConfig(join(directory, 'pglite.config.ts'))
    await Promise.all([loaded.init?.(pg, null!), withExtension.init?.(pg, null!)])

    expect(loaded).toHaveProperty('$development.init')
    expect('definePGliteServerConfig' in globalThis).toBe(false)
    expect(exec.mock.calls).toEqual([
      ['CREATE TABLE base (id int)'],
      ['CREATE TABLE base (id int)'],
    ])
  })

  it('reads the file again on every load', async () => {
    const path = join(directory, 'pglite.config.ts')

    await writeFile(path, "export default definePGliteServerConfig({ init: () => 'first' })")
    const first = await loadPGliteConfig(path)
    await writeFile(path, "export default definePGliteServerConfig({ init: () => 'second' })")
    const second = await loadPGliteConfig(path)

    expect([first.init?.(null!, null!), second.init?.(null!, null!)]).toEqual(['first', 'second'])
  })

  it('loads a file that awaits at its top level', async () => {
    const path = join(directory, 'pglite.config.ts')
    await writeFile(
      path,
      "const answer = await Promise.resolve('awaited')\nexport default definePGliteServerConfig({ init: () => answer })",
    )

    expect((await loadPGliteConfig(path)).init?.(null!, null!)).toBe('awaited')
  })

  it('resolves the imports through `alias`, which the file needs outside Nuxt', async () => {
    await mkdir(join(directory, 'shared'))
    await writeFile(
      join(directory, 'shared', 'schema.ts'),
      "export const schema = 'CREATE TABLE aliased (id int)'",
    )
    await writeFile(
      join(directory, 'pglite.config.ts'),
      [
        "import { schema } from '#shared/schema'",
        'export default definePGliteServerConfig({',
        '  init: (pg: { exec(sql: string): Promise<unknown> }) => pg.exec(schema),',
        '})',
      ].join('\n'),
    )
    const path = join(directory, 'pglite.config')

    await expect(loadPGliteConfig(path)).rejects.toThrow(/#shared\/schema/)

    const { exec } = standInForPGlite()

    await createTestDatabase({ config: path, alias: { '#shared': join(directory, 'shared') } })

    expect(exec.mock.calls).toEqual([['CREATE TABLE aliased (id int)']])
  })

  it('resolves a relative path against `rootDir`', async () => {
    await writeFile(join(directory, 'pglite.config.ts'), 'export default {}')

    expect(await loadPGliteConfig('pglite.config', { rootDir: directory })).toEqual({})
  })

  it('refuses a file it cannot read key by key, a plain value and a missing file', async () => {
    const path = join(directory, 'pglite.config.ts')

    await writeFile(path, 'const config = {}\nexport default definePGliteServerConfig(config)')
    await expect(loadPGliteConfig(path)).rejects.toThrow(
      /pglite\.config\.ts:2:41: .*object literal/,
    )

    await writeFile(path, "export default definePGliteServerConfig({ dataDir: 'memory://' })")
    await expect(loadPGliteConfig(path)).rejects.toThrow(
      /`dataDir` is a plain value.*pass it in `options` where the instance is created\.$/,
    )

    await expect(loadPGliteConfig(join(directory, 'missing'))).rejects.toThrow(/No PGlite config/)
  })
})

describe('loadNuxtTestOptions', () => {
  it('returns what `nuxt.config` implies, from the directories Nuxt resolved', async () => {
    const options = await loadNuxtTestOptions({ rootDir: fixture })

    expect(options).toMatchObject({
      config: join(fixture, 'backend/pglite.config.ts'),
      options: {},
      runtimeConfig: { seed: 'from nuxt.config' },
      alias: { '~~': `${fixture}/` },
      rootDir: fixture,
    })
  })

  it("returns the aliases of the module's own entries, which a config file may import", async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nuxt-pglite-testing-'))
    const path = join(directory, 'pglite.config.ts')
    await writeFile(
      path,
      `import { resolvePGliteConfig } from '#pglite/core'
       import { applyMigrations } from '#pglite/migrations'
       export default definePGliteServerConfig({ init: () => [resolvePGliteConfig.name, applyMigrations.name] })`,
    )

    try {
      const { alias } = await loadNuxtTestOptions({ rootDir: fixture })
      const loaded = await loadPGliteConfig(path, { alias })

      // @ts-expect-error -- the hook of this file takes no argument
      expect(loaded.init?.()).toEqual(['resolvePGliteConfig', 'applyMigrations'])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('returns options `createTestDatabase()` takes as they are', async () => {
    const { exec } = standInForPGlite()

    await createTestDatabase(await loadNuxtTestOptions({ rootDir: fixture }))

    expect(exec.mock.calls).toEqual([[expect.stringMatching(/^CREATE TABLE IF NOT EXISTS items /)]])
  })
})

describe('definePGliteGlobalSetup', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("serves a database for the run from a `config` relative to the project's root, provides it and tears it down", async () => {
    vi.stubEnv('DATABASE_URL', undefined)
    const provide = vi.fn<(key: string, value: { url: string }) => void>()
    const setup = definePGliteGlobalSetup({ config: 'backend/pglite.config' })

    const teardown = await setup({ provide, config: { root: fixture } })
    const [[key, value] = []] = provide.mock.calls
    try {
      expect(key).toBe('pglite')
      expect(value).toEqual({ url: process.env.DATABASE_URL, env: { DATABASE_URL: value?.url } })
      expect(await queryOver(value!.url, 'SELECT count(*)::int AS n FROM items')).toEqual([
        { n: 0 },
      ])
    } finally {
      await teardown()
    }

    expect(process.env.DATABASE_URL).toBeUndefined()
  })
})
