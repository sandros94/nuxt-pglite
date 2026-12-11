import type {
  Extensions,
  PGlite,
  PGliteInterfaceExtensions,
  PGliteOptions,
} from '@electric-sql/pglite'
import type { PGliteWorker, PGliteWorkerOptions } from '@electric-sql/pglite/worker'

import type { PGliteAction } from './actions'

declare global {
  // oxlint-disable-next-line typescript/no-namespace -- an interface the host augments, as `NodeJS.ProcessEnv` is
  namespace NuxtPGlite {
    /**
     * The type of `runtimeConfig` in `init` and `dispose`. In a Nuxt app it is
     * the app's `RuntimeConfig`. Outside Nuxt, augment it to type what you
     * pass as `runtimeConfig`.
     *
     * @example
     * ```ts
     * declare global {
     *   namespace NuxtPGlite {
     *     interface RuntimeConfig {
     *       seed: boolean
     *     }
     *   }
     * }
     * ```
     */
    // oxlint-disable-next-line typescript/no-empty-object-type
    interface RuntimeConfig {}

    /**
     * Where the in-browser instance runs. Left empty, it runs in a worker. In
     * a Nuxt app with `pglite.app.worker` off, the module declares
     * `worker: false` here, which types the instance as a `PGlite` in the tab.
     * Outside Nuxt, declare it when you create the instance that way.
     *
     * @example
     * ```ts
     * declare global {
     *   namespace NuxtPGlite {
     *     interface App {
     *       worker: false
     *     }
     *   }
     * }
     * ```
     */
    // oxlint-disable-next-line typescript/no-empty-object-type
    interface App {}
  }
}

/**
 * The PGlite options that are plain values. A config file does not take them:
 * whoever creates the instance passes them. In a Nuxt app that is the module,
 * which reads them from `pglite.server.options` in `nuxt.config`.
 */
const SERIALIZABLE_OPTIONS = [
  'dataDir',
  'username',
  'database',
  'debug',
  'relaxedDurability',
  'initialMemory',
  'noInitDb',
  'startParams',
  'initDbStartParams',
  'postgresqlconf',
] as const
type SerializableOption = (typeof SERIALIZABLE_OPTIONS)[number]

/** The same for the in-browser instance, set under `pglite.app.options`. */
const SERIALIZABLE_WORKER_OPTIONS = [...SERIALIZABLE_OPTIONS, 'id', 'meta'] as const
type SerializableWorkerOption = (typeof SERIALIZABLE_WORKER_OPTIONS)[number]

/** The type of `runtimeConfig` in `init` and `dispose`. See {@link NuxtPGlite.RuntimeConfig}. */
export type PGliteRuntimeConfig = NuxtPGlite.RuntimeConfig

/** The second argument of `init` and `dispose`. */
export interface PGliteHookContext {
  /**
   * The runtime config at the time the hook reads it. In the app's hooks only
   * what Nuxt exposes in the browser is there: read `runtimeConfig.public`.
   *
   * @throws {Error} When read and no `runtimeConfig` was given where the
   * instance is created (`createPGliteProvider()`, `createTestDatabase()`).
   *
   * @example
   * ```ts
   * // server/pglite.config.ts
   * export default definePGliteServerConfig({
   *   init: async (pg, { runtimeConfig }) => {
   *     await pg.query('INSERT INTO greetings VALUES ($1)', [runtimeConfig.greeting])
   *   },
   * })
   * ```
   *
   * @example
   * ```ts
   * // app/pglite.config.ts
   * export default definePGliteAppConfig({
   *   init: async (pg, { runtimeConfig }) => {
   *     await pg.query('INSERT INTO items (name) VALUES ($1)', [runtimeConfig.public.itemPrefix])
   *   },
   * })
   * ```
   */
  readonly runtimeConfig: PGliteRuntimeConfig
}

/**
 * The hooks of an instance of type `I`. A config holds them, and so do the
 * options of `createPGliteProvider()` when you create the instance yourself.
 */
export interface PGliteHooks<I> {
  /**
   * Runs once on each new instance, before it is handed out. If it throws,
   * the instance closes and the error reaches the caller.
   */
  init?: (pg: I, context: PGliteHookContext) => unknown
  /** Runs before the instance closes through its provider. The instance closes even when it throws. */
  dispose?: (pg: I, context: PGliteHookContext) => unknown
}

/**
 * Environment overrides of a config. At most one applies, and its keys
 * replace the config's keys of the same name: an `init` in `$development`
 * replaces the config's `init`.
 *
 * A build keeps only the override it uses. The other one leaves the bundle,
 * with the imports and functions nothing else in the file uses.
 *
 * @example
 * ```ts
 * // server/pglite.config.ts
 * export default definePGliteServerConfig({
 *   init: (pg) => migrate(pg),
 *   $development: {
 *     init: async (pg) => {
 *       await migrate(pg)
 *       await seed(pg)
 *     },
 *   },
 * })
 * ```
 */
export interface EnvOverrides<C> {
  /** Applies where Nuxt runs in development: `nuxt dev`. */
  $development?: Partial<C>
  /** Applies everywhere else: a build, whatever it is built for. */
  $production?: Partial<C>
}

/** Picks the override to apply: `$development` when `dev` is set, else `$production`. */
export interface PGliteEnv {
  dev: boolean
}

/**
 * The PGlite options that are plain values, such as `dataDir`. In a Nuxt app
 * you set them in `nuxt.config`, as `pglite.server.options`. Outside Nuxt you
 * pass them to `resolvePGliteConfig()`. Every other option holds
 * something to import, and goes in the server's `pglite.config.ts`.
 */
export type SerializablePGliteOptions = Pick<
  PGliteOptions,
  Extract<keyof PGliteOptions, SerializableOption>
>

/**
 * The PGliteWorker options that are plain values. In a Nuxt app you set them
 * in `nuxt.config`, as `pglite.app.options`. Every other option goes in the
 * app's `pglite.config.ts`. The in-browser instance takes no `fs`, `parsers`
 * or `serializers`: they cannot be posted to its worker.
 */
export type SerializablePGliteWorkerOptions = Pick<
  PGliteWorkerOptions,
  Extract<keyof PGliteWorkerOptions, SerializableWorkerOption>
>

/**
 * The config a server instance is created from: every PGlite option plus
 * `init`, `dispose` and `devtoolsActions`. `createPGliteProvider()` takes it.
 * In a Nuxt app the module builds it from `pglite.server.options` and the
 * server's `pglite.config.ts`. Outside Nuxt, write it as one object, or build
 * it with `resolvePGliteConfig()`.
 */
export interface ResolvedPGliteServerConfig<E extends Extensions = {}> extends PGliteOptions<E> {
  /**
   * Runs once on each new instance, before `usePGlite()` returns it. Use it
   * for `CREATE EXTENSION`, schema setup or seeding.
   *
   * - Use the `pg` it receives: `usePGlite()` rejects inside `init`.
   * - If it throws, the instance closes and the error reaches the caller.
   *   The next `usePGlite()` tries again.
   * - With the development socket it runs while Nuxt sets up modules, so
   *   runtime config that later modules add is not there yet.
   *
   * @example
   * ```ts
   * // server/pglite.config.ts
   * import { citext } from '@electric-sql/pglite/contrib/citext'
   *
   * export default definePGliteServerConfig({
   *   extensions: { citext },
   *   init: async (pg) => {
   *     await pg.exec(`
   *       CREATE EXTENSION IF NOT EXISTS citext;
   *       CREATE TABLE IF NOT EXISTS users (email citext PRIMARY KEY);
   *     `)
   *   },
   * })
   * ```
   */
  init?: (
    pg: PGliteInstanceFor<ResolvedPGliteServerConfig<E>>,
    context: PGliteHookContext,
  ) => unknown

  /**
   * Runs before the instance closes through its provider, for example when
   * the server shuts down. Use it to flush or clean up. The instance closes
   * even when `dispose` throws. The development socket closes its instance
   * without calling it.
   *
   * @example
   * ```ts
   * // server/pglite.config.ts
   * export default definePGliteServerConfig({
   *   dispose: (pg) => pg.exec('DELETE FROM sessions WHERE expires_at < now()'),
   * })
   * ```
   */
  dispose?: (
    pg: PGliteInstanceFor<ResolvedPGliteServerConfig<E>>,
    context: PGliteHookContext,
  ) => unknown

  /**
   * Actions listed in the PGlite tab of Nuxt DevTools and in the terminal
   * picker. Each `run` receives `{ pg }`, this instance. They run only in
   * `nuxt dev`, and a build leaves them out.
   *
   * @example
   * ```ts
   * // server/pglite.config.ts
   * export default definePGliteServerConfig({
   *   devtoolsActions: [
   *     {
   *       id: 'count',
   *       label: 'Count test rows',
   *       run: async ({ pg }) => (await pg.query('SELECT count(*)::int AS count FROM test')).rows[0],
   *     },
   *   ],
   * })
   * ```
   */
  devtoolsActions?: PGliteServerAction<E>[]
}

/** What the `run` of a server action receives. */
export interface PGliteServerActionContext<E extends Extensions = {}> {
  pg: PGliteInstanceFor<ResolvedPGliteServerConfig<E>>
}

/** An action that runs against the server instance. See {@link ResolvedPGliteServerConfig.devtoolsActions}. */
export type PGliteServerAction<E extends Extensions = {}> = PGliteAction<
  PGliteServerActionContext<E>
>

/** The type of the instance a config creates, extension namespaces included. */
export type PGliteInstanceFor<C extends { extensions?: Extensions }> = PGlite &
  PGliteInterfaceExtensions<C['extensions']>

type ServerConfigKeys<E extends Extensions> = Omit<
  ResolvedPGliteServerConfig<E>,
  SerializableOption | 'extensions'
> & {
  /** Postgres extensions of the server instance, such as `vector`. */
  extensions?: E
}

/**
 * What the server's `pglite.config.ts` exports: the server instance's
 * extensions, its `init`, `dispose` and `devtoolsActions`, and the PGlite
 * options that hold something to import (`fs`, `loadDataDir`, `parsers`,
 * `serializers`). In a Nuxt app the file sits in the server directory, and
 * you set plain values such as `dataDir` in `nuxt.config`, under
 * `pglite.server.options`.
 *
 * @example
 * ```ts
 * // server/pglite.config.ts
 * import { vector } from '@electric-sql/pglite-pgvector'
 *
 * export default definePGliteServerConfig({
 *   extensions: { vector },
 *   init: (pg) => pg.exec('CREATE EXTENSION IF NOT EXISTS vector'),
 * })
 * ```
 */
export type PGliteServerConfig<E extends Extensions = {}> = ServerConfigKeys<E> &
  EnvOverrides<ServerConfigKeys<E>>

/**
 * The config the in-browser instance is created from: the PGliteWorker
 * options plus the keys of {@link PGliteAppConfig}. The module builds it from
 * `pglite.app.options` and the app's `pglite.config.ts`.
 */
export interface ResolvedPGliteAppConfig<
  E extends Extensions = {},
  C extends Extensions = {},
> extends Omit<
  PGliteWorkerOptions,
  // The options are posted to the worker, which a function does not survive.
  'extensions' | 'fs' | 'pgDataProxyFs' | 'parsers' | 'serializers' | 'onStdout' | 'onStderr'
> {
  /** Postgres extensions, such as `vector`. They load in the worker, or in the tab with `pglite.app.worker` off. */
  extensions?: E
  /** Extensions that add a namespace to the instance, such as `live` or `electricSync`. They load in the tab. */
  mainThreadExtensions?: C
  /**
   * Runs once in each tab that creates the instance, before `usePGlite()`
   * returns it. Tabs share one database, so write it to run more than once
   * (`IF NOT EXISTS`). Read `runtimeConfig.public` here.
   *
   * @example
   * ```ts
   * // app/pglite.config.ts
   * export default definePGliteAppConfig({
   *   init: (pg) => pg.exec('CREATE TABLE IF NOT EXISTS items (id serial PRIMARY KEY, name text)'),
   * })
   * ```
   */
  init?: (
    pg: PGliteAppInstanceFor<ResolvedPGliteAppConfig<E, C>>,
    context: PGliteHookContext,
  ) => unknown
  /** Runs before the instance closes through `pglite.close()`. The instance closes even when it throws. */
  dispose?: (
    pg: PGliteAppInstanceFor<ResolvedPGliteAppConfig<E, C>>,
    context: PGliteHookContext,
  ) => unknown
  /**
   * Actions listed in the PGlite tab of Nuxt DevTools. Each runs in the app's
   * tab and receives `{ pg }`, the in-browser instance. They run only in
   * `nuxt dev`, and a build leaves them out.
   *
   * @example
   * ```ts
   * // app/pglite.config.ts
   * export default definePGliteAppConfig({
   *   devtoolsActions: [
   *     {
   *       id: 'clear',
   *       label: 'Clear the test table',
   *       run: async ({ pg }) => (await pg.query('DELETE FROM test')).affectedRows,
   *     },
   *   ],
   * })
   * ```
   */
  devtoolsActions?: PGliteAppAction<C, E>[]
}

/** What the `run` of an app action receives. */
export interface PGliteAppActionContext<C extends Extensions = {}, E extends Extensions = {}> {
  pg: PGliteAppInstanceFor<{ extensions?: E; mainThreadExtensions?: C }>
}

/** An action that runs against the in-browser instance. See {@link ResolvedPGliteAppConfig.devtoolsActions}. */
export type PGliteAppAction<C extends Extensions = {}, E extends Extensions = {}> = PGliteAction<
  PGliteAppActionContext<C, E>
>

/**
 * The type of the in-browser instance a config creates in a worker. The
 * `mainThreadExtensions` add their namespaces to it. The `extensions` stay in
 * the worker.
 */
export type PGliteAppWorkerInstanceFor<C extends { mainThreadExtensions?: Extensions }> =
  PGliteWorker & PGliteInterfaceExtensions<C['mainThreadExtensions']>

/**
 * The type of the in-browser instance a config creates in the tab, without a
 * worker. `extensions` and `mainThreadExtensions` both add their namespaces.
 */
export type PGliteAppMainThreadInstanceFor<
  C extends { extensions?: Extensions; mainThreadExtensions?: Extensions },
> = PGlite &
  PGliteInterfaceExtensions<C['extensions']> &
  PGliteInterfaceExtensions<C['mainThreadExtensions']>

/**
 * The type of the in-browser instance a config creates: the worker's, or the
 * tab's when {@link NuxtPGlite.App} declares `worker: false`.
 */
export type PGliteAppInstanceFor<
  C extends { extensions?: Extensions; mainThreadExtensions?: Extensions },
> = NuxtPGlite.App extends { worker: false }
  ? PGliteAppMainThreadInstanceFor<C>
  : PGliteAppWorkerInstanceFor<C>

type AppConfigKeys<E extends Extensions, C extends Extensions> = Omit<
  ResolvedPGliteAppConfig<E, C>,
  SerializableWorkerOption | 'extensions' | 'mainThreadExtensions'
> & {
  /** Postgres extensions, such as `vector`. They load in the worker, or in the tab with `pglite.app.worker` off. */
  extensions?: E
  /** Extensions that add a namespace to the instance, such as `live` or `electricSync`. They load in the tab. */
  mainThreadExtensions?: C
}

/**
 * What the app's `pglite.config.ts` exports: the in-browser instance's
 * `extensions` and `mainThreadExtensions`, its `init`, `dispose` and
 * `devtoolsActions`, and `loadDataDir`. The file sits in the app directory.
 * You set plain values such as `dataDir` in `nuxt.config`, under
 * `pglite.app.options`.
 *
 * @example
 * ```ts
 * // app/pglite.config.ts
 * import { live } from '@electric-sql/pglite/live'
 * import { vector } from '@electric-sql/pglite-pgvector'
 *
 * export default definePGliteAppConfig({
 *   extensions: { vector },
 *   mainThreadExtensions: { live },
 * })
 * ```
 */
export type PGliteAppConfig<E extends Extensions = {}, C extends Extensions = {}> = AppConfigKeys<
  E,
  C
> &
  EnvOverrides<AppConfigKeys<E, C>>

/**
 * Declares the server instance's config and types `usePGlite()` with its
 * extensions. Returns the config unchanged.
 *
 * In a Nuxt app it is a global: use it in `pglite.config.ts`, in the server
 * directory, without an import. Elsewhere, import it from `nuxt-pglite/core`.
 *
 * In a Nuxt app, write the default export as
 * `export default definePGliteServerConfig({ … })` or as a plain object
 * literal. The build fails on any other default export, such as a variable or
 * another call, and on a spread or a computed key at the top level.
 *
 * The config takes no plain value such as `dataDir`. In a Nuxt app, set those
 * in `nuxt.config`, as `pglite.server.options`. Outside Nuxt, pass them where
 * you create the instance.
 *
 * @example
 * ```ts
 * // server/pglite.config.ts
 * export default definePGliteServerConfig({
 *   init: (pg) => pg.exec('CREATE TABLE IF NOT EXISTS visits (id serial PRIMARY KEY)'),
 * })
 * ```
 *
 * @example
 * ```ts
 * // outside Nuxt
 * import {
 *   createPGliteProvider,
 *   definePGliteServerConfig,
 *   resolvePGliteConfig,
 * } from 'nuxt-pglite/core'
 *
 * const config = definePGliteServerConfig({
 *   init: (pg) => pg.exec('CREATE TABLE IF NOT EXISTS visits (id serial PRIMARY KEY)'),
 * })
 *
 * export const pglite = createPGliteProvider(
 *   resolvePGliteConfig(config, { options: { dataDir: '.data/pglite' } }),
 * )
 * ```
 */
/* @__NO_SIDE_EFFECTS__ */
export function definePGliteServerConfig<E extends Extensions = {}>(
  config: PGliteServerConfig<E>,
): PGliteServerConfig<E> {
  return config
}

/**
 * Declares the in-browser instance's config and types `usePGlite()` with its
 * `mainThreadExtensions`. Returns the config unchanged.
 *
 * In a Nuxt app it is a global: use it in `pglite.config.ts`, in the app
 * directory, without an import. The default export follows the rules of
 * {@link definePGliteServerConfig}, and plain values such as `dataDir` go in
 * `nuxt.config`, as `pglite.app.options`.
 *
 * @example
 * ```ts
 * // app/pglite.config.ts
 * import { live } from '@electric-sql/pglite/live'
 *
 * export default definePGliteAppConfig({
 *   mainThreadExtensions: { live },
 *   init: (pg) => pg.exec('CREATE TABLE IF NOT EXISTS items (id serial PRIMARY KEY, name text)'),
 * })
 * ```
 */
/* @__NO_SIDE_EFFECTS__ */
export function definePGliteAppConfig<E extends Extensions = {}, C extends Extensions = {}>(
  config: PGliteAppConfig<E, C>,
): PGliteAppConfig<E, C> {
  return config
}

/**
 * The type {@link resolvePGliteConfig} returns for what a config file
 * exports.
 */
export type ResolvedPGliteServerConfigOf<C> = C extends { extensions?: infer E extends Extensions }
  ? ResolvedPGliteServerConfig<E>
  : ResolvedPGliteServerConfig

/** The type {@link resolvePGliteAppConfig} returns for what a config file exports. */
export type ResolvedPGliteAppConfigOf<C> = ResolvedPGliteAppConfig<
  C extends { extensions?: infer E extends Extensions } ? E : {},
  C extends { mainThreadExtensions?: infer M extends Extensions } ? M : {}
>

/** The instance a config file is for. */
export type PGliteConfigSide = 'server' | 'app'

const SERIALIZABLE: Record<PGliteConfigSide, readonly string[]> = {
  server: SERIALIZABLE_OPTIONS,
  app: SERIALIZABLE_WORKER_OPTIONS,
}

/**
 * Returns why a config file may not hold `key`, at its top level or in an
 * override, or `undefined` for a key it takes.
 */
export function refuseConfigKey(key: string, side: PGliteConfigSide): string | undefined {
  if (key === '$test') {
    return '`$test` is not an override of this file: pass what only tests need to `createTestDatabase()`, or branch on `import.meta.test` inside `init`.'
  }
  if (side === 'app' && key === 'clientExtensions') {
    return '`clientExtensions` is now `mainThreadExtensions`: rename it.'
  }
  if (SERIALIZABLE[side].includes(key)) {
    return `\`${key}\` is a plain value, which this file does not take: in a Nuxt app set \`pglite.${side}.options.${key}\` in \`nuxt.config\`, elsewhere pass it in \`options\` where the instance is created.`
  }

  return undefined
}

/**
 * Applies the `$development` or `$production` override that matches `env`, and
 * removes the two keys. Without `env`, only removes them. The override's keys
 * replace the config's keys, without a deep merge.
 *
 * @example
 * ```ts
 * import { resolveEnvConfig } from 'nuxt-pglite/core'
 *
 * const seed = () => {}
 * const config = resolveEnvConfig({ init: undefined, $development: { init: seed } }, { dev: true })
 * // { init: seed }
 * ```
 */
export function resolveEnvConfig<C extends object>(
  config: C & EnvOverrides<C>,
  env?: PGliteEnv,
): C {
  const override = env && (env.dev ? config.$development : config.$production)
  const resolved: C & EnvOverrides<C> = { ...config, ...override }
  delete resolved.$development
  delete resolved.$production
  return resolved
}

/** Options of `resolvePGliteConfig()`. */
export interface ResolvePGliteConfigOptions extends Partial<PGliteEnv> {
  /** The plain PGlite options, such as `dataDir`. The config's own keys win. */
  options?: SerializablePGliteOptions
}

/**
 * Returns the config a server instance is created from: `options`, then the
 * config's keys, then the override `dev` selects. Without `dev`, no override
 * applies. Pass the result to `createPGliteProvider()` to use a config
 * outside Nuxt.
 *
 * @example
 * ```ts
 * import { createPGliteProvider, resolvePGliteConfig } from 'nuxt-pglite/core'
 *
 * import config from './server/pglite.config'
 *
 * const pglite = createPGliteProvider(
 *   resolvePGliteConfig(config, { options: { dataDir: '.data/pglite' }, dev: true }),
 * )
 * const pg = await pglite.use()
 * ```
 */
export function resolvePGliteConfig<E extends Extensions = {}>(
  config: PGliteServerConfig<E> | undefined,
  { options, dev }: ResolvePGliteConfigOptions = {},
): ResolvedPGliteServerConfig<E> {
  const own = resolveEnvConfig<ServerConfigKeys<E>>(
    config ?? {},
    dev === undefined ? undefined : { dev },
  )

  return { ...options, ...own }
}

/** Options of `resolvePGliteAppConfig()`. */
export interface ResolvePGliteAppConfigOptions extends Partial<PGliteEnv> {
  /** The plain PGliteWorker options, such as `dataDir`. The config's own keys win. */
  options?: SerializablePGliteWorkerOptions
}

/**
 * Returns the config the in-browser instance is created from: `options`, then
 * the config's keys, then the override `dev` selects. Without `dev`, no
 * override applies.
 */
export function resolvePGliteAppConfig<E extends Extensions = {}, C extends Extensions = {}>(
  config: PGliteAppConfig<E, C> | undefined,
  { options, dev }: ResolvePGliteAppConfigOptions = {},
): ResolvedPGliteAppConfig<E, C> {
  const own = resolveEnvConfig<AppConfigKeys<E, C>>(
    config ?? {},
    dev === undefined ? undefined : { dev },
  )

  return { ...options, ...own }
}

const NO_RUNTIME_CONFIG =
  '[nuxt-pglite] A hook read `runtimeConfig`, but none was given where the instance is created: pass `runtimeConfig` there.'

/** Builds the hook context. Reading `runtimeConfig` calls the getter, or throws without one. */
export function createHookContext(runtimeConfig?: () => PGliteRuntimeConfig): PGliteHookContext {
  return {
    get runtimeConfig() {
      if (!runtimeConfig) {
        throw new Error(NO_RUNTIME_CONFIG)
      }
      return runtimeConfig()
    },
  }
}
