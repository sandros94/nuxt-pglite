import type { NuxtLogger, NuxtTerminal } from '@nuxt/kit'
import type { HookResult } from '@nuxt/schema'
import type { DevToolsTerminalHost } from '@vitejs/devtools-kit'

import type { PGliteAction } from './runtime/core/actions'
import type {
  SerializablePGliteOptions,
  SerializablePGliteWorkerOptions,
} from './runtime/core/config'
import type { SocketEnv } from './runtime/socket/env'
import type { SocketProvider } from './runtime/socket/providers'

export type { PGliteAction, PGliteActionInfo, PGliteActionSide } from './runtime/core/actions'
export type { PGliteAppAction, PGliteAppActionContext } from './runtime/app/config'
export type {
  SerializablePGliteOptions,
  SerializablePGliteWorkerOptions,
} from './runtime/core/config'
export type { PGliteServerAction, PGliteServerActionContext } from './runtime/server/config'
export type { SocketEnv } from './runtime/socket/env'
export type { SocketProvider } from './runtime/socket/providers'

/**
 * Options of the development socket, set as `pglite.socket` in `nuxt.config`.
 *
 * @example
 * ```ts
 * export default defineNuxtConfig({
 *   modules: ['nuxt-pglite'],
 *   pglite: {
 *     socket: { port: 5455, env: 'DATABASE_URL' },
 *   },
 * })
 * ```
 */
export interface SocketOptions {
  /**
   * Interface to listen on.
   * @default '127.0.0.1'
   */
  host?: string
  /**
   * Port to listen on. Pin it when external tools (`drizzle-kit`, `psql`)
   * need a fixed URL.
   * @default 0 (a free port)
   */
  port?: number
  /**
   * Directory to serve a Unix socket from, instead of `host`. A relative path
   * resolves from the root directory. The socket file is
   * `.s.PGSQL.<port>`, with port 5432 unless `port` is set.
   */
  path?: string
  /**
   * Environment variables to set to the socket's connection URL.
   *
   * - A string names one variable that receives the URL.
   * - A map gives each variable a string, or a function of the URL.
   * - `false` sets nothing.
   *
   * A variable is set only when it is unset or empty, so a database URL you
   * already configured wins. Once the dev server is up, a warning names each
   * variable that does not hold the socket's value.
   * @default 'DATABASE_URL'
   *
   * @example
   * ```ts
   * pglite: {
   *   socket: {
   *     env: {
   *       DATABASE_URL: (url) => url,
   *       DATABASE_DRIVER: 'postgres',
   *     },
   *   },
   * }
   * ```
   */
  env?: string | false | SocketEnv
  /**
   * Sets the variables a hosting provider sets for its database, instead of
   * `DATABASE_URL`. The variables in `env` override them.
   *
   * - `netlify`: `NETLIFY_DB_URL` and `NETLIFY_DB_DRIVER=server`.
   *
   * @example
   * ```ts
   * pglite: {
   *   socket: { provider: 'netlify' },
   * }
   * ```
   */
  provider?: SocketProvider
  /**
   * Maximum number of clients connected at once. The socket refuses clients
   * past it with SQLSTATE 53300.
   * @default Infinity
   */
  maxConnections?: number
  /**
   * Milliseconds a client may stay idle inside a transaction before the socket
   * disconnects it and rolls back its transaction. `0` disables the timeout.
   * @default 0
   */
  idleInTransactionTimeout?: number
  /**
   * Actions listed in the PGlite tab of Nuxt DevTools and in the terminal
   * picker. They run in the `nuxt dev` process and reach the database through
   * the socket URL. Other modules add theirs with the
   * `pglite:devtools:actions` hook.
   *
   * @example
   * ```ts
   * import type { PGliteSocketAction } from 'nuxt-pglite'
   *
   * const studio: PGliteSocketAction = {
   *   id: 'drizzle-studio',
   *   label: 'Open Drizzle Studio',
   *   run: async ({ env, terminals }) => {
   *     if (!terminals) {
   *       return 'Nuxt DevTools is not running. Run "pnpm exec drizzle-kit studio" in a terminal instead.'
   *     }
   *     // DevTools keeps one terminal per id: the one of a finished run makes room.
   *     const earlier = terminals.sessions.get('drizzle-studio')
   *     if (earlier?.status === 'running') {
   *       return 'Drizzle Studio is already running, see the terminals of Nuxt DevTools.'
   *     }
   *     if (earlier) {
   *       terminals.remove(earlier)
   *     }
   *     await terminals.startChildProcess(
   *       { command: 'pnpm', args: ['exec', 'drizzle-kit', 'studio'], env },
   *       { id: 'drizzle-studio', title: 'Drizzle Studio' },
   *     )
   *   },
   * }
   *
   * export default defineNuxtConfig({
   *   pglite: { socket: { devtoolsActions: [studio] } },
   * })
   * ```
   */
  devtoolsActions?: PGliteSocketAction[]
}

/**
 * What the `run` of a `socket` action receives.
 *
 * @example
 * ```ts
 * const printUrl: PGliteSocketAction = {
 *   id: 'socket-url',
 *   label: 'Print the socket URL',
 *   run: ({ socketUrl, logger }) => {
 *     logger.info(socketUrl)
 *     return socketUrl
 *   },
 * }
 * ```
 */
export interface PGliteSocketActionContext {
  /** Connection URL of the development socket. */
  socketUrl: string
  /**
   * The variables the socket set, with their values. Spread them into the
   * environment of a command so it reaches the socket as the app does.
   */
  env: Record<string, string>
  /** Data directory the socket serves. `undefined` for an in-memory database. */
  dataDir?: string
  /**
   * The terminals of Nuxt DevTools. Its `startChildProcess()` starts a
   * long-running command and streams its output to a terminal there.
   * `undefined` until DevTools is ready, and in an app that does not install it.
   */
  terminals: DevToolsTerminalHost | undefined
  /** The `nuxt dev` terminal. Use it to prompt or notify. */
  terminal: NuxtTerminal
  logger: NuxtLogger
}

/**
 * An action that runs in the `nuxt dev` process and reaches the database
 * through the socket URL, such as a CLI, a migration or a database studio.
 * See {@link SocketOptions.devtoolsActions}.
 */
export type PGliteSocketAction = PGliteAction<PGliteSocketActionContext>

/** Options of the server instance, set as `pglite.server` in `nuxt.config`. */
export interface ServerOptions {
  /**
   * Registers `usePGlite()` in Nitro and bundles PGlite into the server.
   * Disable it to keep PGlite out of the build, for example when only the
   * development socket should run PGlite.
   * @default true
   */
  enabled: boolean
  /**
   * The plain PGlite options of the server instance, such as `dataDir`. What
   * holds something to import (`extensions`, `init`) goes in
   * `pglite.config.ts`, in the server directory. A relative `dataDir`
   * resolves from the root directory. Set `NUXT_PGLITE_DATA_DIR` to override
   * `dataDir` at runtime. Unset, `dataDir` is `.data/pglite`.
   * @default {}
   *
   * @example
   * ```ts
   * pglite: {
   *   server: { options: { dataDir: '.data/db' } },
   * }
   * ```
   */
  options: SerializablePGliteOptions
  /**
   * Creates the instance when the server starts, instead of on the first
   * `usePGlite()`.
   * @default false
   */
  eager: boolean
}

/** Options of the in-browser instance, set as `pglite.app` in `nuxt.config`. */
export interface AppOptions {
  /**
   * Registers the in-browser instance, `usePGlite()`, `useLiveQuery()` and
   * `useLiveIncrementalQuery()` in the app. Needs the Vite builder.
   * @default false
   */
  enabled: boolean
  /**
   * The plain PGliteWorker options of the in-browser instance, such as
   * `dataDir`. What holds something to import (`extensions`,
   * `mainThreadExtensions`, `init`) goes in `pglite.config.ts`, in the app
   * directory.
   * @default {}
   *
   * @example
   * ```ts
   * pglite: {
   *   app: { enabled: true, options: { dataDir: 'idb://my-app' } },
   * }
   * ```
   */
  options: SerializablePGliteWorkerOptions
  /**
   * Creates the instance when the app loads, instead of on the first
   * `usePGlite()`.
   * @default false
   */
  eager: boolean
  /**
   * Runs the instance in a Web Worker, shared between the tabs of the app.
   * Set it to `false` to run the instance in the tab itself, where a worker is
   * not an option, such as a test environment without `Worker`. The tabs then
   * share nothing, and nothing coordinates two of them opening the same
   * persistent `dataDir`. The module then ignores the worker's `id` and `meta`
   * options. A build contains the code of only one of the two.
   * @default true
   */
  worker: boolean
}

/** Module options with every default applied. See {@link ModuleOptions}. */
export interface ResolvedModuleOptions {
  server: ServerOptions
  app: AppOptions
  socket: boolean | SocketOptions
  devtools: boolean
}

/**
 * Options of `nuxt-pglite`, set under the `pglite` key of `nuxt.config`.
 *
 * @example
 * ```ts
 * export default defineNuxtConfig({
 *   modules: ['nuxt-pglite'],
 *   pglite: {
 *     server: { eager: true },
 *     app: { enabled: true },
 *     socket: { port: 5455 },
 *   },
 * })
 * ```
 */
export interface ModuleOptions {
  /** The server instance, reached with `usePGlite()` in Nitro. */
  server?: Partial<ServerOptions>
  /** The in-browser instance, reached with `usePGlite()` in the app. */
  app?: Partial<AppOptions>
  /**
   * Serves the server instance, as `server.options` and the server's
   * `pglite.config.ts` describe it, with its `$development` override, over the
   * Postgres wire protocol in `nuxt dev`. Drivers and tools
   * outside the app (`drizzle-kit`, `psql`) connect to it through a URL,
   * which `useRuntimeConfig().pglite.url` and, by default, `DATABASE_URL`
   * hold. Works with `server.enabled: false`.
   * @default false
   *
   * @example
   * ```ts
   * pglite: {
   *   server: { enabled: false },
   *   socket: { port: 5455 },
   * }
   * ```
   */
  socket?: boolean | SocketOptions
  /**
   * Adds the PGlite tab to Nuxt DevTools in `nuxt dev`, when DevTools is
   * enabled.
   * @default true
   */
  devtools?: boolean
}

/** Hooks `nuxt-pglite` calls during `nuxt dev`. */
export interface ModuleHooks {
  /**
   * Collects the `socket` actions once every module is set up. Push yours to
   * the array. Called only while the development socket runs.
   *
   * @example
   * ```ts
   * // in a Nuxt module's setup
   * nuxt.hook('pglite:devtools:actions', (actions) => {
   *   actions.push({
   *     id: 'my-module:url',
   *     label: 'Print the socket URL',
   *     run: ({ socketUrl, logger }) => logger.info(socketUrl),
   *   })
   * })
   * ```
   */
  'pglite:devtools:actions': (actions: PGliteSocketAction[]) => HookResult
  /**
   * Opens the action picker in the terminal. Registered only in an
   * interactive `nuxt dev` with actions to pick from.
   *
   * @example
   * ```ts
   * await nuxt.callHook('pglite:devtools:prompt')
   * ```
   */
  'pglite:devtools:prompt': () => HookResult
}

/**
 * The `pglite` key of the runtime config.
 *
 * @example
 * ```ts
 * const { url } = useRuntimeConfig().pglite
 * ```
 */
export interface ModuleRuntimeConfig {
  pglite: {
    /** Connection URL of the development socket. Empty when it does not run. */
    url: string
    /**
     * Overrides the server instance's `dataDir` at runtime. Set it with
     * `NUXT_PGLITE_DATA_DIR`.
     */
    dataDir: string
  }
}
