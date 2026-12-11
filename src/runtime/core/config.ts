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
   * Runs once on each new instance, before its provider hands it out. In a
   * Nuxt app that is before `usePGlite()` returns it. Use it for
   * `CREATE EXTENSION`, schema setup or seeding.
   *
   * - Use the `pg` it receives: on the server, `usePGlite()` rejects inside
   *   `init`.
   * - If it throws, the instance closes and the error reaches the caller.
   *   The next `usePGlite()` tries again.
   * - In the browser it runs once in each tab that creates the instance. Tabs
   *   share one database, so write it to run more than once
   *   (`IF NOT EXISTS`). Read `runtimeConfig.public` there.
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
   *
   * @example
   * ```ts
   * // app/pglite.config.ts
   * export default definePGliteAppConfig({
   *   init: (pg) => pg.exec('CREATE TABLE IF NOT EXISTS items (id serial PRIMARY KEY, name text)'),
   * })
   * ```
   */
  init?: (pg: I, context: PGliteHookContext) => unknown

  /**
   * Runs before the instance closes through its provider: on `close()`, and
   * when a Nuxt app's server shuts down. Use it to flush or clean up. The
   * instance closes even when `dispose` throws. The development socket closes
   * its instance without calling it.
   *
   * @example
   * ```ts
   * // server/pglite.config.ts
   * export default definePGliteServerConfig({
   *   dispose: (pg) => pg.exec('DELETE FROM sessions WHERE expires_at < now()'),
   * })
   * ```
   */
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

/** The type of the instance a config creates, extension namespaces included. */
export type PGliteInstanceFor<C extends { extensions?: Extensions }> = PGlite &
  PGliteInterfaceExtensions<C['extensions']>

/**
 * The type of the instance a config creates in a worker. The
 * `mainThreadExtensions` add their namespaces to it. The `extensions` stay in
 * the worker.
 */
export type PGliteWorkerInstanceFor<C extends { mainThreadExtensions?: Extensions }> =
  PGliteWorker & PGliteInterfaceExtensions<C['mainThreadExtensions']>

/**
 * The config a `PGlite` instance is created from: every PGlite option plus
 * `init`, `dispose` and `devtoolsActions`. `createPGliteProvider()` takes it.
 * Write it as one object, or build it with `resolvePGliteConfig()` from a
 * {@link PGliteConfig} and the plain options. In a Nuxt app the module builds
 * the server instance's from `pglite.server.options` and the server's
 * `pglite.config.ts`.
 */
export interface ResolvedPGliteConfig<E extends Extensions = {}>
  extends PGliteOptions<E>, PGliteHooks<PGliteInstanceFor<{ extensions?: E }>> {
  // `NoInfer`: an action typed for fewer extensions must not narrow the config's own.
  /**
   * Tasks to run on demand against this instance. Each `run` receives
   * `{ pg }`. In a Nuxt app the PGlite tab of Nuxt DevTools and the terminal
   * picker list them. They run only in `nuxt dev`, and a build leaves them
   * out.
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
  devtoolsActions?: PGliteAction<{ pg: PGliteInstanceFor<{ extensions?: NoInfer<E> }> }>[]
}

type ConfigKeys<E extends Extensions> = Omit<
  ResolvedPGliteConfig<E>,
  SerializableOption | 'extensions'
> & {
  /** Postgres extensions of the instance, such as `vector`. */
  extensions?: E
}

/**
 * What a config file exports for a `PGlite` instance: its extensions, its
 * `init`, `dispose` and `devtoolsActions`, and the PGlite options that hold
 * something to import (`fs`, `loadDataDir`, `parsers`, `serializers`). It
 * takes no plain value such as `dataDir`: pass those to
 * `resolvePGliteConfig()`. In a Nuxt app this is the server's
 * `pglite.config.ts`, and the plain values go in `nuxt.config`, under
 * `pglite.server.options`.
 *
 * @example
 * ```ts
 * import { vector } from '@electric-sql/pglite-pgvector'
 * import { definePGliteConfig } from 'nuxt-pglite/core'
 *
 * export default definePGliteConfig({
 *   extensions: { vector },
 *   init: (pg) => pg.exec('CREATE EXTENSION IF NOT EXISTS vector'),
 * })
 * ```
 */
export type PGliteConfig<E extends Extensions = {}> = ConfigKeys<E> & EnvOverrides<ConfigKeys<E>>

/**
 * The config a `PGliteWorker` instance is created from: the PGliteWorker
 * options plus the keys of {@link PGliteWorkerConfig}. `I` is the instance
 * its hooks and actions receive: the worker's by default. A host that may
 * create the instance some other way states its own, as the Nuxt module does
 * with `pglite.app.worker` off.
 */
export interface ResolvedPGliteWorkerConfig<
  E extends Extensions = {},
  M extends Extensions = {},
  I = PGliteWorkerInstanceFor<{ mainThreadExtensions?: M }>,
>
  extends
    Omit<
      PGliteWorkerOptions,
      // The options are posted to the worker, which a function does not survive.
      'extensions' | 'fs' | 'pgDataProxyFs' | 'parsers' | 'serializers' | 'onStdout' | 'onStderr'
    >,
    PGliteHooks<I> {
  /** Postgres extensions, such as `vector`. They load in the worker. */
  extensions?: E
  /** Extensions that add a namespace to the instance, such as `live` or `electricSync`. They load in the tab. */
  mainThreadExtensions?: M
  // `NoInfer`, as in `ResolvedPGliteConfig`.
  /**
   * Tasks to run on demand against this instance. Each `run` receives
   * `{ pg }` and runs in the tab. In a Nuxt app the PGlite tab of Nuxt
   * DevTools lists them. They run only in `nuxt dev`, and a build leaves them
   * out.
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
  devtoolsActions?: PGliteAction<{ pg: NoInfer<I> }>[]
}

type WorkerConfigKeys<E extends Extensions, M extends Extensions, I> = Omit<
  ResolvedPGliteWorkerConfig<E, M, I>,
  SerializableWorkerOption | 'extensions' | 'mainThreadExtensions'
> & {
  /** Postgres extensions, such as `vector`. They load in the worker. */
  extensions?: E
  /** Extensions that add a namespace to the instance, such as `live` or `electricSync`. They load in the tab. */
  mainThreadExtensions?: M
}

/**
 * What a config file exports for a `PGliteWorker` instance: its `extensions`
 * and `mainThreadExtensions`, its `init`, `dispose` and `devtoolsActions`,
 * and `loadDataDir`. It takes no plain value such as `dataDir`, and nothing
 * that cannot be posted to a worker (`fs`, `parsers`, `serializers`). In a
 * Nuxt app this is the app's `pglite.config.ts`, written with
 * `definePGliteAppConfig()`.
 *
 * `definePGliteConfig()` types a `PGlite` instance's config. For this one,
 * check the object against the type.
 *
 * @example
 * ```ts
 * import { live } from '@electric-sql/pglite/live'
 * import { vector } from '@electric-sql/pglite-pgvector'
 * import type { PGliteWorkerConfig } from 'nuxt-pglite/core'
 *
 * export default {
 *   extensions: { vector },
 *   mainThreadExtensions: { live },
 *   init: (pg) => pg.live.query('SELECT 1'),
 * } satisfies PGliteWorkerConfig<{ vector: typeof vector }, { live: typeof live }>
 * ```
 */
export type PGliteWorkerConfig<
  E extends Extensions = {},
  M extends Extensions = {},
  I = PGliteWorkerInstanceFor<{ mainThreadExtensions?: M }>,
> = WorkerConfigKeys<E, M, I> & EnvOverrides<WorkerConfigKeys<E, M, I>>

/**
 * Declares the config of a `PGlite` instance and infers its extensions, so
 * that `init`, `dispose` and the instance are typed with them. Returns the
 * config unchanged.
 *
 * In a Nuxt app, use `definePGliteServerConfig()` and
 * `definePGliteAppConfig()` in the config files, where they are globals.
 *
 * The config takes no plain value such as `dataDir`: pass them where you
 * create the instance.
 *
 * @example
 * ```ts
 * import { createPGliteProvider, definePGliteConfig, resolvePGliteConfig } from 'nuxt-pglite/core'
 *
 * const config = definePGliteConfig({
 *   init: (pg) => pg.exec('CREATE TABLE IF NOT EXISTS visits (id serial PRIMARY KEY)'),
 * })
 *
 * export const pglite = createPGliteProvider(
 *   resolvePGliteConfig(config, { options: { dataDir: '.data/pglite' } }),
 * )
 * ```
 */
/* @__NO_SIDE_EFFECTS__ */
export function definePGliteConfig<E extends Extensions = {}>(
  config: PGliteConfig<E>,
): PGliteConfig<E> {
  return config
}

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

/** Options of `resolvePGliteConfig()`. `O` is the type of the plain options the instance takes. */
export interface ResolvePGliteConfigOptions<
  O = SerializablePGliteOptions,
> extends Partial<PGliteEnv> {
  /** The plain options, such as `dataDir`. The config's own keys win. */
  options?: O
}

/**
 * Returns the config an instance is created from: `options`, then the
 * config's keys, then the override `dev` selects. Without `dev`, no override
 * applies. It takes the config of either kind of instance, and returns the
 * resolved config of the same kind. Pass a `PGlite` instance's to
 * `createPGliteProvider()`.
 *
 * @example
 * ```ts
 * import { createPGliteProvider, resolvePGliteConfig } from 'nuxt-pglite/core'
 *
 * import config from './pglite.config'
 *
 * const pglite = createPGliteProvider(
 *   resolvePGliteConfig(config, { options: { dataDir: '.data/pglite' }, dev: true }),
 * )
 * const pg = await pglite.use()
 * ```
 */
export function resolvePGliteConfig<E extends Extensions = {}>(
  config: PGliteConfig<E> | undefined,
  options?: ResolvePGliteConfigOptions,
): ResolvedPGliteConfig<E>
export function resolvePGliteConfig<
  E extends Extensions = {},
  M extends Extensions = {},
  I = unknown,
>(
  config: PGliteWorkerConfig<E, M, I> | undefined,
  options?: ResolvePGliteConfigOptions<SerializablePGliteWorkerOptions>,
): ResolvedPGliteWorkerConfig<E, M, I>
export function resolvePGliteConfig(
  config: object | undefined,
  { options, dev }: ResolvePGliteConfigOptions<object> = {},
): object {
  const { $development, $production, ...own }: EnvOverrides<object> = config ?? {}
  const override = dev === undefined ? undefined : dev ? $development : $production

  return { ...options, ...own, ...override }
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
