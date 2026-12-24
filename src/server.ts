import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { isAbsolute, relative, resolve } from 'pathe'
import {
  addNitroPlugin,
  addServerImports,
  addServerTemplate,
  addTypeTemplate,
  importModule,
  runWithNuxtContext,
  useLogger,
  useRuntimeConfig,
  useTerminal,
} from '@nuxt/kit'
import type { Resolver } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import defu from 'defu'
import { createJiti } from 'jiti'
import type { PGlite } from '@electric-sql/pglite'

import { configId } from './config'
import type { ConfigFiles } from './config'
import { importServerConfig } from './runtime/config/load'
import { createHookContext, resolvePGliteConfig } from './runtime/core/config'
import type {
  PGliteHookContext,
  PGliteRuntimeConfig,
  ResolvedPGliteConfig,
  SerializablePGliteOptions,
} from './runtime/core/config'
import { createPGliteSocketServer } from './runtime/socket/server'
import { resolveSocketEnv } from './runtime/socket/env'
import { createInstance } from './runtime/core/instance'
import { toHostDataDir } from './runtime/core/data-dir'
import { clearDatabase, resetInstance } from './instance'
import { createServerDatabase } from './runtime/devtools/server'
import type { DatabaseHandler } from './runtime/devtools/commands'
import { resolvePgDump } from './pg-dump'
import type { PgDumpResolution } from './pg-dump'
import { corePathForTypes, withoutExtension } from './utils/imports'
import type { PGliteSocketServer } from './runtime/socket/server'
import type { ResolvedModuleOptions } from './options'
import type { ModuleSocketOptions } from './types'

const CONFIG_ID = '#pglite/server-config'

export interface ServerSetup {
  socket?: RunningSocket
  tools?: PgDumpResolution
  maxTransferBytes?: number
  /** What the Nuxt process presents to the development endpoint in Nitro. Each `nuxt dev` start has its own. */
  devSecret?: string
}

/** Registers the server side and, in `nuxt dev`, starts the socket, which runs even with the server side disabled. */
export async function setupServer(
  { server: options, socket: socketOptions, devtools, maxTransferBytes }: ResolvedModuleOptions,
  { server: configPath }: ConfigFiles,
  nuxt: Nuxt,
  resolver: Resolver,
): Promise<ServerSetup> {
  const logger = useLogger('nuxt-pglite')

  const instanceOptions = { dataDir: '.data/pglite', ...options.options }
  const path = toHostDataDir(instanceOptions.dataDir)
  if (path) {
    instanceOptions.dataDir = resolve(nuxt.options.rootDir, path)
  }

  if (configPath && !options.enabled && !socketOptions) {
    logger.warn(
      `\`${relative(nuxt.options.rootDir, configPath)}\` is not used: \`pglite.server\` and \`pglite.socket\` are disabled.`,
    )
  }

  // Empty by default, so only `NUXT_PGLITE_*` variables override the config.
  nuxt.options.runtimeConfig.pglite = defu(nuxt.options.runtimeConfig.pglite, {
    url: '',
    dataDir: '',
  })

  // Nuxt needs the private key at build time to accept the URL at runtime.
  const env = typeof socketOptions === 'object' ? socketOptions.env : undefined
  if (
    env === 'NUXT_DATABASE_URL' ||
    (typeof env === 'object' && Object.hasOwn(env, 'NUXT_DATABASE_URL'))
  ) {
    nuxt.options.runtimeConfig.databaseUrl ??= ''
  }

  if (
    devtools &&
    maxTransferBytes !== undefined &&
    (!Number.isSafeInteger(maxTransferBytes) || maxTransferBytes < 0)
  ) {
    throw new RangeError(
      'Set pglite.maxTransferBytes to a non-negative integer in bytes or omit it for no limit.',
    )
  }
  const tools = nuxt.options.dev && devtools ? await resolvePgDump(nuxt.options.rootDir) : undefined
  const dumpURL = tools && 'entry' in tools ? pathToFileURL(tools.entry).href : undefined
  const socket =
    nuxt.options.dev && socketOptions
      ? await startSocket(
          socketOptions === true ? {} : socketOptions,
          nuxt,
          instanceOptions,
          configPath,
          logger,
          tools && { rootDir: nuxt.options.rootDir, dumpURL },
        )
      : undefined

  addServerTypes(configPath, resolver)
  if (!options.enabled) {
    return { socket, tools, maxTransferBytes }
  }

  // A full file path, so any bundler resolves the generated import. Not the core index, which reaches the provider and its `import('@electric-sql/pglite')`.
  const corePath = await resolver.resolvePath('./runtime/core/config')
  const devSecret = nuxt.options.dev ? randomBytes(32).toString('hex') : undefined

  const management =
    tools && !socket ? await resolver.resolvePath('./runtime/devtools/server') : undefined
  addServerTemplate({
    filename: CONFIG_ID,
    getContents: () =>
      [
        `import { resolvePGliteConfig } from ${JSON.stringify(corePath)}`,
        configPath
          ? `import userConfig from ${JSON.stringify(configId(configPath, 'server'))}`
          : `const userConfig = undefined`,
        ...(management
          ? [
              `import { createServerDatabase } from ${JSON.stringify(management)}`,
              `export const development = { createServerDatabase, rootDir: ${JSON.stringify(nuxt.options.rootDir)}, dumpURL: ${JSON.stringify(dumpURL)}, maxTransferBytes: ${JSON.stringify(maxTransferBytes)} }`,
            ]
          : ['export const development = undefined']),
        `export const socketDataDir = ${JSON.stringify(socket?.config.dataDir)}`,
        `export const eager = ${String(options.eager)}`,
        `export const devSecret = ${JSON.stringify(devSecret)}`,
        `export default resolvePGliteConfig(userConfig, ${JSON.stringify({ options: instanceOptions, dev: nuxt.options.dev })})`,
      ].join('\n'),
  })
  addServerImports([{ name: 'usePGlite', from: resolver.resolve('./runtime/server') }])

  addNitroPlugin({
    nitro2: resolver.resolve('./runtime/server/plugins/nitro2/pglite'),
    nitro3: resolver.resolve('./runtime/server/plugins/nitro3/pglite'),
  })

  return { socket, devSecret, tools, maxTransferBytes }
}

// Declared even while disabled, so the module's own sources type-check.
function addServerTypes(configPath: string | undefined, resolver: Resolver) {
  addTypeTemplate(
    {
      filename: 'types/nuxt-pglite-server.d.ts',
      getContents: () =>
        [
          // No import statements: inside an ambient module declaration they may not name a path, but `import()` types may.
          `declare module '${CONFIG_ID}' {`,
          `  export const socketDataDir: string | undefined`,
          `  export const eager: boolean`,
          `  export const devSecret: string | undefined`,
          `  export const development: { createServerDatabase: typeof import('${corePathForTypes(resolver, './runtime/devtools/server')}').createServerDatabase; rootDir: string; dumpURL?: string; maxTransferBytes?: number } | undefined`,
          configPath
            ? `  const config: import('${corePathForTypes(resolver, './runtime/server/config')}').ResolvedPGliteServerConfigOf<typeof import('${withoutExtension(configPath)}').default>`
            : `  const config: import('${corePathForTypes(resolver, './runtime/core/config')}').ResolvedPGliteConfig`,
          `  export default config`,
          `}`,
        ].join('\n'),
    },
    { nitro: true, nuxt: true, node: false },
  )
}

/** The built-in `socket` action that recreates the socket's database. */
export const RESET_ACTION = { id: 'reset-database', label: 'Reset database' } as const

const REFUSAL_HINT = 'Choose a database in Nuxt DevTools, or fix the cause and restart `nuxt dev`.'

export interface RunningSocket {
  server: PGliteSocketServer
  config: ResolvedPGliteConfig
  dataDir: string | undefined
  /** The variables the socket set, with their values. */
  env: Record<string, string>
  /** Why creating the instance or its `init` failed, until a successful reset. */
  readonly failure: Error | undefined
  database?: DatabaseHandler
  /** Throws while there is no instance. */
  use(): PGlite
  /** Recreates the instance from an empty data directory behind the same URL, disconnecting clients. */
  reset(): Promise<void>
}

/** Starts the socket in the Nuxt process, refusing clients until a reset when the instance cannot be created. */
async function startSocket(
  socketOptions: ModuleSocketOptions,
  nuxt: Nuxt,
  instanceOptions: SerializablePGliteOptions,
  configPath: string | undefined,
  logger: ReturnType<typeof useLogger>,
  management?: { rootDir: string; dumpURL?: string },
): Promise<RunningSocket> {
  const { env, provider, devtoolsActions: _actions, ...serverOptions } = socketOptions

  // jiti, so the app's aliases (`~~`, `#pglite/*`) resolve as in the server bundle. Uncached: a restart after a config edit runs in this same process, where a cached module would return the previous config.
  const jiti = createJiti(nuxt.options.rootDir, {
    alias: nuxt.options.alias,
    moduleCache: false,
  })
  const config = resolvePGliteConfig(
    configPath ? await importServerConfig(configPath, jiti) : undefined,
    { options: instanceOptions, dev: nuxt.options.dev },
  )
  // `init` runs during this module's setup: runtime config that later modules add is not there yet.
  const context: PGliteHookContext = createHookContext(() =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- typed loosely by `@nuxt/kit`
    runWithNuxtContext(nuxt, () => useRuntimeConfig() as PGliteRuntimeConfig),
  )

  const task = useTerminal().startTask('Starting PGlite…')
  const { PGlite } = await importModule<typeof import('@electric-sql/pglite')>(
    '@electric-sql/pglite',
    { url: pathToFileURL(nuxt.options.rootDir + '/') },
  )

  let db: PGlite | undefined
  let failure: Error | undefined
  const server = createPGliteSocketServer(null, {
    ...serverOptions,
    path:
      serverOptions.path && !isAbsolute(serverOptions.path)
        ? resolve(nuxt.options.rootDir, serverOptions.path)
        : serverOptions.path,
    logger: (...message: unknown[]) => logger.warn(message.map(String).join(' ')),
  })
  async function activate(pg: PGlite) {
    await server.serve(pg)
    db = pg
    failure = undefined
  }
  async function deactivate() {
    await server.refuse(new Error('the database is being recreated'))
    db = undefined
  }
  // The socket has never run the Nitro dispose hook. It disconnects clients before closing their instance.
  const managed =
    management && !config.fs && !config.pgDataProxyFs
      ? createServerDatabase(
          { ...config, dispose: undefined },
          {
            ...management,
            engine: async () => PGlite,
            runtimeConfig: () => context.runtimeConfig,
            activate,
            deactivate,
          },
        )
      : undefined
  const closeDatabase = () => (managed ? managed.provider.close() : db?.close())
  try {
    if (managed) await managed.provider.use()
    else {
      db = await createInstance(PGlite, config, context)
      await server.serve(db)
    }
  } catch (error) {
    failure = asError(error)
  }
  let variables: Record<string, string>
  try {
    if (failure) {
      await server.refuse(failure, { hint: REFUSAL_HINT })
    }
    await server.listen()
    // Inside the try: an `env` function may throw once the socket listens.
    variables = resolveNuxtSocketEnv({ env, provider }, server.url, {
      databaseUrl: nuxt.options.runtimeConfig.databaseUrl,
      logger,
    })
  } catch (error) {
    task.stop('PGlite socket could not start', 'failure')
    // The socket first: closing it waits for the message running on `db`.
    await server.close()
    await closeDatabase()
    throw error
  }

  nuxt.options.runtimeConfig.pglite.url = server.url
  const { exported, restoreEnv } = exportEnv(variables, nuxt, logger)
  const names = Object.keys(exported)
  const listening = `PGlite socket ${failure ? 'refusing clients' : 'listening'} at ${server.url}${names.length ? ` (${names.join(', ')})` : ''}`
  if (failure) {
    task.stop(`${listening}: the instance could not be created`, 'failure')
    logger.error('PGlite could not start. The socket refuses clients until recovery.', failure)
  } else {
    task.stop(listening)
  }

  // Shutdown waits for the last operation, then stops the socket before closing its instance.
  let pending: Promise<unknown> = Promise.resolve()
  let closed = false
  function exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (closed) return Promise.reject(new Error('The dev server is closing.'))
    const run = pending.then(operation).catch(async (error: unknown) => {
      if (!db) {
        failure = asError(error)
        await server.refuse(failure, { hint: REFUSAL_HINT })
      }
      throw error
    })
    pending = run.catch(() => {})
    return run
  }

  async function reset() {
    if (managed)
      return managed.provider.reset((path, release) =>
        clearDatabase(path ?? config.dataDir, release),
      )
    const created = await resetInstance(PGlite, config, context, async () => {
      const previous = db
      await deactivate()
      await previous?.close()
    })
    try {
      await activate(created)
    } catch (error) {
      await created.close()
      throw error
    }
  }

  nuxt.hook('close', async () => {
    closed = true
    await pending
  })

  async function closeSocket() {
    restoreEnv()
    await server.close()
    await closeDatabase()
  }

  // Register immediately in case startup fails. At ready, move cleanup behind Nitro
  // so requests and pools can finish using the socket and its URL.
  const removeStartupClose = nuxt.hook('close', closeSocket)

  nuxt.hooks.hookOnce('ready', () => {
    removeStartupClose()

    // A rejected close hook skips the remaining hooks. afterEach still runs but
    // doesn't await cleanup, so keep the awaited hook for normal shutdown.
    const removeFallback = nuxt.hooks.afterEach(({ name }) => {
      if (name !== 'close') return
      removeFallback()
      void closeSocket().catch((error: unknown) =>
        logger.error('Failed to close the PGlite socket.', error),
      )
    })

    nuxt.hook('close', () => {
      removeFallback()
      return closeSocket()
    })
  })

  return {
    server,
    config,
    get dataDir() {
      return db?.dataDir ?? config.dataDir
    },
    database:
      managed &&
      ((command) =>
        exclusive(async () => {
          const result = await managed.run(command)
          if (
            !db &&
            'error' in result &&
            (command.type === 'switch' || command.type === 'replace')
          ) {
            failure = new Error(result.error)
            await server.refuse(failure, { hint: REFUSAL_HINT })
          }
          return result
        })),
    env: exported,
    get failure() {
      return failure
    },
    use() {
      if (!db) {
        throw new Error(`PGlite is not ready: ${failure?.message ?? 'the database is being reset'}`)
      }
      return db
    },
    reset() {
      return exclusive(reset)
    },
  }
}

export function resolveNuxtSocketEnv(
  { env, provider }: ModuleSocketOptions,
  url: string,
  { databaseUrl, logger }: { databaseUrl?: unknown; logger: { warn(message: string): void } },
): Record<string, string> {
  const variables = resolveSocketEnv({ env, provider }, url)
  if (!('DATABASE_URL' in variables || 'NUXT_DATABASE_URL' in variables)) return variables

  // Never point one client at PGlite while another already targets a configured database.
  const configured = ['DATABASE_URL', 'NUXT_DATABASE_URL'].filter((name) => process.env[name])
  if (databaseUrl) configured.push('runtimeConfig.databaseUrl')
  if (configured.length) {
    logger.warn(
      `The PGlite socket left DATABASE_URL and NUXT_DATABASE_URL unchanged. Clear ${configured.join(' and ')} to use the local database.`,
    )
    const { DATABASE_URL: _pg, NUXT_DATABASE_URL: _nuxt, ...other } = variables
    return other
  }

  if (env === undefined && !provider && databaseUrl === '') variables.NUXT_DATABASE_URL = url
  return variables
}

/** Sets each unset or empty variable and restores only those still holding the socket's value. */
function exportEnv(
  variables: Record<string, string>,
  nuxt: Nuxt,
  logger: ReturnType<typeof useLogger>,
): { exported: Record<string, string>; restoreEnv: () => void } {
  const exported: Record<string, string> = {}
  const previous: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(variables)) {
    if (!process.env[name]) {
      previous[name] = process.env[name]
      process.env[name] = value
      exported[name] = value
    }
  }

  const warned = new Set<string>()
  const check = () => {
    for (const [name, value] of Object.entries(variables)) {
      if (process.env[name] === value || warned.has(name)) {
        continue
      }
      warned.add(name)
      logger.warn(
        name in exported
          ? `\`${name}\` was overwritten after nuxt-pglite set it, so code reading it does not reach the PGlite socket. If another module emulates a database, disable its emulation.`
          : `\`${name}\` was already set, so it is left as is and does not reach the PGlite socket. Unset it, or disable the database emulation that sets it, to use PGlite.`,
      )
    }
  }
  nuxt.hook('ready', check)
  nuxt.hook('listen', check)

  function restoreEnv() {
    for (const [name, value] of Object.entries(exported)) {
      if (process.env[name] === value) {
        restore(name, previous[name])
      }
    }
  }

  return { exported, restoreEnv }
}

function restore(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name]
  } else {
    process.env[name] = value
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}
