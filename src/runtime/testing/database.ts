import { resolve } from 'node:path'

import type { Extensions, PGlite } from '@electric-sql/pglite'

import { createHookContext, resolvePGliteServerConfig } from '../core/config'
import type {
  PGliteHookContext,
  PGliteInstanceFor,
  PGliteRuntimeConfig,
  PGliteServerConfig,
  ResolvedPGliteServerConfig,
  SerializablePGliteOptions,
} from '../core/config'
import { toHostDataDir } from '../core/data-dir'
import { createInstance } from '../core/instance'
import type { PGliteClass } from '../core/instance'
import { resolveSocketEnv } from '../socket/env'
import type { SocketEnvOptions } from '../socket/env'
import { createPGliteSocketServer } from '../socket/server'
import type { PGliteSocketServer, PGliteSocketServerOptions } from '../socket/server'
import { loadPGliteConfig } from './config'

/**
 * Socket options of `createTestDatabase()`: the options of `pglite.socket`
 * without `devtoolsActions`, plus `user`, `database` and `logger`.
 */
export interface TestSocketOptions extends PGliteSocketServerOptions, SocketEnvOptions {}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }

/** Options of `createTestDatabase()`. */
export interface TestDatabaseOptions<E extends Extensions = {}> {
  /**
   * The server instance's config, or the path of its file, which loads as
   * `loadPGliteConfig()` does. Neither `$development` nor `$production`
   * applies: the database gets the config's own keys.
   * @default {}
   *
   * @example
   * ```ts
   * await createTestDatabase({ config: 'server/pglite.config' })
   * ```
   *
   * @example
   * ```ts
   * // With the `$development` override, for its seed
   * import { resolveEnvConfig } from 'nuxt-pglite/core'
   * import { loadPGliteConfig } from 'nuxt-pglite/testing'
   *
   * const config = await loadPGliteConfig('server/pglite.config')
   *
   * await createTestDatabase({ config: resolveEnvConfig(config, { dev: true }) })
   * ```
   */
  config?: PGliteServerConfig<E> | string

  /**
   * The plain PGlite options, as `pglite.server.options` holds them in
   * `nuxt.config`. The database ignores its `dataDir` and uses the
   * `dataDir` of this call.
   * @default {}
   */
  options?: SerializablePGliteOptions

  /**
   * What `init` and `dispose` receive as `runtimeConfig`. It needs only the
   * keys your hooks read. Without it, a hook that reads `runtimeConfig`
   * throws.
   *
   * @example
   * ```ts
   * await createTestDatabase({
   *   config: 'server/pglite.config',
   *   runtimeConfig: { greeting: 'hello' },
   * })
   * ```
   */
  runtimeConfig?: DeepPartial<PGliteRuntimeConfig>

  /**
   * Import aliases the config file uses, such as `~~` or `#shared`: name to
   * absolute path, as in `nuxt.options.alias`. Applies when `config` is a path.
   */
  alias?: Record<string, string>

  /**
   * The directory a relative `config` path and a relative `dataDir` resolve
   * from: the app's root.
   * @default process.cwd()
   */
  rootDir?: string

  /**
   * Where the database stores its data. The default keeps tests away from
   * the app's data. A relative path on disk resolves from `rootDir`, and
   * `createTestDatabase()` creates its missing parent directories.
   * @default 'memory://'
   */
  dataDir?: string

  /**
   * Serves the database over the Postgres wire protocol, for code that
   * connects through a URL. `true` listens on a free port on `127.0.0.1`.
   * @default false
   */
  socket?: boolean | TestSocketOptions

  /**
   * Sets the socket's variables, such as `DATABASE_URL`, on `process.env`
   * while the database is open. It sets only unset or empty variables, and
   * leaves a variable that holds another value as is, with a warning.
   * @default true when `socket` is set
   */
  exportEnv?: boolean
}

/** A test database returned by `createTestDatabase()`. */
export interface TestDatabase<E extends Extensions = {}> {
  /** The PGlite instance, typed with the config's extensions. */
  pg: PGliteInstanceFor<ResolvedPGliteServerConfig<E>>

  /** Connection URL of the socket. `undefined` without `socket`. */
  url?: string

  /** The socket's variables with their values, set on `process.env` or not. Empty without `socket`. */
  env: Record<string, string>

  /**
   * Returns an isolated in-memory copy of the database's current state, with
   * the same extensions. `init` does not run again. The copy gets its own
   * socket on a free port when this database has one, or as `socket` says.
   * It never sets variables on `process.env`: pass its `env` on instead.
   *
   * @throws {Error} Rejects when this database is closed.
   *
   * @example
   * ```ts
   * const shared = await createTestDatabase({ config: 'server/pglite.config' })
   * let db: TestDatabase
   *
   * beforeEach(async () => {
   *   db = await shared.fork()
   * })
   * afterEach(() => db.close())
   * ```
   */
  fork(options?: { socket?: boolean | TestSocketOptions }): Promise<TestDatabase<E>>

  /**
   * Closes the open forks and the socket, runs the config's `dispose`, closes
   * the instance and restores the variables it set. Forks skip `dispose`.
   */
  close(): Promise<void>
}

/**
 * Creates a PGlite database from the app's own config, `init` included, for
 * tests. Share it across a test file, or give each test an isolated copy
 * with `fork()`.
 *
 * It needs no Nuxt. In a Nuxt app, `loadNuxtTestOptions()` from
 * `nuxt-pglite/testing/nuxt` returns the options that `nuxt.config` implies.
 *
 * @example
 * ```ts
 * import { createTestDatabase } from 'nuxt-pglite/testing'
 * import { afterAll, beforeAll, expect, it } from 'vitest'
 *
 * let db: Awaited<ReturnType<typeof createTestDatabase>>
 *
 * beforeAll(async () => {
 *   db = await createTestDatabase({ config: 'server/pglite.config' })
 * })
 * afterAll(() => db.close())
 *
 * it('starts empty', async () => {
 *   const { rows } = await db.pg.query('SELECT * FROM items')
 *   expect(rows).toEqual([])
 * })
 * ```
 *
 * @example
 * ```ts
 * // Code under test reads DATABASE_URL
 * const db = await createTestDatabase({ config: 'server/pglite.config', socket: true })
 * process.env.DATABASE_URL // db.url
 * ```
 */
export function createTestDatabase<E extends Extensions = {}>(
  options?: TestDatabaseOptions<E>,
): Promise<TestDatabase<E>>
export async function createTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const { alias, config: input = {}, dataDir = 'memory://', socket = false } = options
  const { rootDir = process.cwd(), exportEnv = Boolean(socket), runtimeConfig } = options
  const context = createHookContext(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as much of it as the hooks under test read
    runtimeConfig && (() => runtimeConfig as PGliteRuntimeConfig),
  )

  const [{ PGlite }, loaded] = await Promise.all([
    // Dynamic: `@electric-sql/pglite` is an optional peer.
    import('@electric-sql/pglite'),
    typeof input === 'string' ? loadPGliteConfig(input, { alias, rootDir }) : input,
  ])
  /**
   * Drops a custom `fs`: it takes the place of `dataDir`, so the test database
   * would write to the app's data.
   */
  const { fs: _fs, ...rest } = resolvePGliteServerConfig(loaded, { options: options.options })
  const path = toHostDataDir(dataDir)
  const config: ResolvedPGliteServerConfig = {
    ...rest,
    dataDir: path ? resolve(rootDir, path) : dataDir,
  }
  const pg = await createInstance(PGlite, config, context)

  return openDatabase(PGlite, config, pg, { socket, exportEnv, dispose: context })
}

interface OpenOptions {
  socket: boolean | TestSocketOptions
  exportEnv: boolean
  /** Context for the config's `dispose`. Unset for a fork, which skips it. */
  dispose?: PGliteHookContext
  onClose?: () => void
}

/** Closes `pg` when serving it fails. */
async function openDatabase(
  PGlite: PGliteClass,
  config: ResolvedPGliteServerConfig,
  pg: PGlite,
  { socket, exportEnv, dispose, onClose }: OpenOptions,
): Promise<TestDatabase> {
  let server: PGliteSocketServer | undefined
  let env: Record<string, string> = {}
  if (socket) {
    const { env: names, provider, ...serverOptions } = socket === true ? {} : socket
    const created = createPGliteSocketServer(pg, serverOptions)
    try {
      await created.listen()
      // Inside the try: an `env` function may throw.
      env = resolveSocketEnv({ env: names, provider }, created.url)
    } catch (error) {
      // The socket first: closing it waits for the message running on `pg`.
      await created.close()
      await pg.close()
      throw error
    }
    server = created
  }
  const exported = exportEnv ? setUnsetVariables(env) : {}

  const forks = new Set<TestDatabase>()
  let closing: Promise<void> | undefined

  const shutdown = async () => {
    /**
     * allSettled, not all: close the instance only once nothing runs on it,
     * whatever failed.
     */
    const settled = await Promise.allSettled([
      ...[...forks].map((child) => child.close()),
      server?.close(),
    ])
    try {
      if (dispose) {
        await config.dispose?.(pg, dispose)
      }
    } finally {
      unsetVariables(exported)
      await pg.close()
      onClose?.()
    }
    const failed = settled.find((result) => result.status === 'rejected')
    if (failed) {
      throw failed.reason
    }
  }

  const assertOpen = () => {
    if (closing) {
      throw new Error('[nuxt-pglite] The test database is closed, so it cannot be forked.')
    }
  }

  return {
    pg,
    url: server?.url,
    env,
    async fork({ socket: forkSocket = inheritSocket(socket) } = {}) {
      assertOpen()
      const snapshot = await pg.dumpDataDir('none')
      // In memory: PGlite opens a `dataDir` or custom `fs` from one instance only.
      const { dataDir: _dataDir, fs: _fs, ...options } = config
      const copy = await PGlite.create({ ...options, loadDataDir: snapshot })
      const child = await openDatabase(PGlite, config, copy, {
        socket: forkSocket,
        exportEnv: false,
        onClose: () => forks.delete(child),
      })
      // The parent closed meanwhile, without this one among its forks.
      if (closing) {
        await child.close()
        assertOpen()
      }
      forks.add(child)
      return child
    },
    close() {
      closing ??= shutdown()
      return closing
    },
  }
}

/** The parent's socket options without `port` and `path`, which the parent holds. */
function inheritSocket(socket: boolean | TestSocketOptions): boolean | TestSocketOptions {
  if (typeof socket !== 'object') {
    return socket
  }
  const { port: _port, path: _path, ...rest } = socket
  return rest
}

/** Sets each unset or empty variable and warns about the others, returning what it set. */
function setUnsetVariables(variables: Record<string, string>): ExportedVariables {
  const exported: ExportedVariables = {}
  for (const [name, value] of Object.entries(variables)) {
    const current = process.env[name]
    if (!current) {
      exported[name] = { value, previous: current }
      process.env[name] = value
    } else if (current !== value) {
      console.warn(
        `[nuxt-pglite] \`${name}\` was already set. Unset it, or pass the test database's values on explicitly: \`db.env\` holds them (\`inject('pglite').env\` with \`definePGliteGlobalSetup\`).`,
      )
    }
  }
  return exported
}

/** Restores only the variables that still hold the values it set. */
function unsetVariables(exported: ExportedVariables): void {
  for (const [name, { value, previous }] of Object.entries(exported)) {
    if (process.env[name] !== value) {
      continue
    }
    if (previous === undefined) {
      delete process.env[name]
    } else {
      process.env[name] = previous
    }
  }
}

type ExportedVariables = Record<string, { value: string; previous: string | undefined }>
