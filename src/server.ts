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
import { resetInstance } from './instance'
import { corePathForTypes, withoutExtension } from './utils/imports'
import type { PGliteSocketServer } from './runtime/socket/server'
import type { ResolvedModuleOptions } from './options'
import type { ModuleSocketOptions } from './types'

const CONFIG_ID = '#pglite/server-config'

export interface ServerSetup {
  socket?: RunningSocket
  /** What the Nuxt process presents to the development endpoint in Nitro. Each `nuxt dev` start has its own. */
  devSecret?: string
}

/** Registers the server side and, in `nuxt dev`, starts the socket, which runs even with the server side disabled. */
export async function setupServer(
  { server: options, socket: socketOptions }: ResolvedModuleOptions,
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

  const socket =
    nuxt.options.dev && socketOptions
      ? await startSocket(
          socketOptions === true ? {} : socketOptions,
          nuxt,
          instanceOptions,
          configPath,
          logger,
        )
      : undefined

  addServerTypes(configPath, resolver)
  if (!options.enabled) {
    return { socket }
  }

  /**
   * A full file path, so any bundler resolves the generated import. Not the
   * core index, which reaches the provider and its `import('@electric-sql/pglite')`.
   */
  const corePath = await resolver.resolvePath('./runtime/core/config')
  const devSecret = nuxt.options.dev ? randomBytes(32).toString('hex') : undefined

  addServerTemplate({
    filename: CONFIG_ID,
    getContents: () =>
      [
        `import { resolvePGliteConfig } from ${JSON.stringify(corePath)}`,
        configPath
          ? `import userConfig from ${JSON.stringify(configId(configPath, 'server'))}`
          : `const userConfig = undefined`,
        `export const socketDataDir = ${JSON.stringify(socket?.dataDir)}`,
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

  return { socket, devSecret }
}

// Declared even while disabled, so the module's own sources type-check.
function addServerTypes(configPath: string | undefined, resolver: Resolver) {
  addTypeTemplate(
    {
      filename: 'types/nuxt-pglite-server.d.ts',
      getContents: () =>
        [
          // No import statements: inside an ambient module declaration they may
          // not name a path, but `import()` types may.
          `declare module '${CONFIG_ID}' {`,
          `  export const socketDataDir: string | undefined`,
          `  export const eager: boolean`,
          `  export const devSecret: string | undefined`,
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

const REFUSAL_HINT = `Restart \`nuxt dev\` once the cause is fixed, or run the "${RESET_ACTION.label}" action (Nuxt DevTools, PGlite tab) to recreate the database from scratch.`

export interface RunningSocket {
  server: PGliteSocketServer
  config: ResolvedPGliteConfig
  dataDir: string | undefined
  /** The variables the socket set, with their values. */
  env: Record<string, string>
  /** Why creating the instance or its `init` failed, until a successful reset. */
  readonly failure: Error | undefined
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
): Promise<RunningSocket> {
  const { env, provider, devtoolsActions: _actions, ...serverOptions } = socketOptions

  /**
   * jiti, so the app's aliases (`~~`, `#pglite/*`) resolve as in the server
   * bundle. Uncached: a restart after a config edit runs in this same process,
   * where a cached module would return the previous config.
   */
  const jiti = createJiti(nuxt.options.rootDir, {
    alias: nuxt.options.alias,
    moduleCache: false,
  })
  const config = resolvePGliteConfig(
    configPath ? await importServerConfig(configPath, jiti) : undefined,
    { options: instanceOptions, dev: nuxt.options.dev },
  )
  /**
   * `init` runs during this module's setup: runtime config that later modules
   * add is not there yet.
   */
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
  await createInstance(PGlite, config, context).then(
    (created) => {
      db = created
    },
    (error: unknown) => {
      failure = asError(error)
    },
  )

  const server = createPGliteSocketServer(db ?? null, {
    ...serverOptions,
    path:
      serverOptions.path && !isAbsolute(serverOptions.path)
        ? resolve(nuxt.options.rootDir, serverOptions.path)
        : serverOptions.path,
    logger: (...message: unknown[]) => logger.warn(message.map(String).join(' ')),
  })
  let variables: Record<string, string>
  try {
    if (failure) {
      await server.refuse(failure, { hint: REFUSAL_HINT })
    }
    await server.listen()
    // Inside the try: an `env` function may throw once the socket listens.
    variables = resolveSocketEnv({ env, provider }, server.url)
  } catch (error) {
    task.stop('PGlite socket could not start', 'failure')
    // The socket first: closing it waits for the message running on `db`.
    await server.close()
    await db?.close()
    throw error
  }

  nuxt.options.runtimeConfig.pglite.url = server.url
  const exported = exportEnv(variables, nuxt, logger)
  const names = Object.keys(exported)
  const listening = `PGlite socket ${failure ? 'refusing clients' : 'listening'} at ${server.url}${names.length ? ` (${names.join(', ')})` : ''}`
  if (failure) {
    task.stop(`${listening}: the instance could not be created`, 'failure')
    logger.error('PGlite could not be created; the socket refuses clients until a reset.', failure)
  } else {
    task.stop(listening)
  }

  /**
   * Resets run one at a time. Shutdown waits for the running one and refuses
   * new ones, which would create an instance nothing closes.
   */
  let resetting: Promise<void> = Promise.resolve()
  let closed = false

  async function reset() {
    let released = false
    let created: PGlite | undefined
    try {
      created = await resetInstance(PGlite, config, context, async () => {
        released = true
        await server.refuse(new Error('the database is being reset'))
        const previous = db
        db = undefined
        await previous?.close()
      })
      db = created
      await server.serve(created)
    } catch (error) {
      // A reset that fails before anything was released leaves the instance serving.
      if (released) {
        failure = asError(error)
        /**
         * Close an instance the socket could not serve, or it keeps holding
         * the data directory.
         */
        db = undefined
        await Promise.all([server.refuse(failure, { hint: REFUSAL_HINT }), created?.close()])
      }
      throw error
    }
    failure = undefined
  }

  nuxt.hook('close', async () => {
    closed = true
    await resetting.catch(() => {})
    await server.close()
    await db?.close()
  })

  return {
    server,
    config,
    dataDir: config.dataDir,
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
      if (closed) {
        return Promise.reject(new Error('PGlite cannot be reset: the dev server is closing.'))
      }
      const run = resetting.catch(() => {}).then(reset)
      resetting = run
      return run
    },
  }
}

/** Sets each unset or empty variable, warns about any that later stop holding the socket's value, and restores them on close. */
function exportEnv(
  variables: Record<string, string>,
  nuxt: Nuxt,
  logger: ReturnType<typeof useLogger>,
): Record<string, string> {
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

  nuxt.hook('close', () => {
    for (const [name, value] of Object.entries(exported)) {
      if (process.env[name] === value) {
        restore(name, previous[name])
      }
    }
  })

  return exported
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
