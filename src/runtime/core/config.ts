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
     * The type of `runtimeConfig` in `init` and `dispose`. Augment it to type
     * what you pass as `runtimeConfig`.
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
 * whoever creates the instance passes them.
 */
export const SERIALIZABLE_OPTIONS = [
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

/** The same for a `PGliteWorker` instance, with the worker's own. */
export const SERIALIZABLE_WORKER_OPTIONS = [...SERIALIZABLE_OPTIONS, 'id', 'meta'] as const
type SerializableWorkerOption = (typeof SERIALIZABLE_WORKER_OPTIONS)[number]

/** The type of `runtimeConfig` in `init` and `dispose`. See {@link NuxtPGlite.RuntimeConfig}. */
export type PGliteRuntimeConfig = NuxtPGlite.RuntimeConfig

/** The second argument of `init` and `dispose`. */
export interface PGliteHookContext {
  /**
   * The runtime config at the time the hook reads it.
   *
   * @throws {Error} When read and no `runtimeConfig` was given where the
   * instance is created (`createPGliteProvider()`, `createTestDatabase()`).
   *
   * @example
   * ```ts
   * import { definePGliteConfig } from 'nuxt-pglite/core'
   *
   * export default definePGliteConfig({
   *   init: async (pg, { runtimeConfig }) => {
   *     await pg.query('INSERT INTO greetings VALUES ($1)', [runtimeConfig.greeting])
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
   * Runs once on each new instance, before its provider hands it out. Use it
   * for `CREATE EXTENSION`, schema setup or seeding.
   *
   * - Use the `pg` it receives: inside `init`, the provider's `use()` rejects
   *   or never resolves.
   * - If it throws, the instance closes and the error reaches the caller.
   *   The next `use()` tries again.
   * - In the browser it runs once in each tab that creates the instance. When
   *   tabs share one database, write it to run more than once
   *   (`IF NOT EXISTS`).
   *
   * @example
   * ```ts
   * import { citext } from '@electric-sql/pglite/contrib/citext'
   * import { definePGliteConfig } from 'nuxt-pglite/core'
   *
   * export default definePGliteConfig({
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
  init?: (pg: I, context: PGliteHookContext) => unknown

  /**
   * Runs before the instance closes through its provider's `close()`. Use it
   * to flush or clean up. The instance closes even when `dispose` throws.
   *
   * @example
   * ```ts
   * import { definePGliteConfig } from 'nuxt-pglite/core'
   *
   * export default definePGliteConfig({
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
 * @example
 * ```ts
 * import { definePGliteConfig } from 'nuxt-pglite/core'
 *
 * export default definePGliteConfig({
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
export interface PGliteEnvOverrides<C> {
  /** Applies when `resolvePGliteConfig()` gets `dev: true`. */
  $development?: Partial<C>
  /** Applies when `resolvePGliteConfig()` gets `dev: false`. */
  $production?: Partial<C>
}

/**
 * The PGlite options that are plain values, such as `dataDir`. You pass them
 * to `resolvePGliteConfig()`. Every other option holds something to import,
 * and goes in the config file.
 */
export type SerializablePGliteOptions = Pick<
  PGliteOptions,
  Extract<keyof PGliteOptions, SerializableOption>
>

/**
 * The PGliteWorker options that are plain values. You pass them to
 * `resolvePGliteConfig()`. Every other option goes in the config file. A
 * `PGliteWorker` instance takes no `fs`, `parsers` or `serializers`: they
 * cannot be posted to its worker.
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
 * {@link PGliteConfig} and the plain options.
 */
export interface ResolvedPGliteConfig<E extends Extensions = {}>
  extends PGliteOptions<E>, PGliteHooks<PGliteInstanceFor<{ extensions?: E }>> {
  // `NoInfer`: an action typed for fewer extensions must not narrow the config's own.
  /**
   * Tasks to run on demand against this instance, which a development tool of
   * the host lists and runs. Each `run` receives `{ pg }`.
   *
   * @example
   * ```ts
   * import { definePGliteConfig } from 'nuxt-pglite/core'
   *
   * export default definePGliteConfig({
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
 * `resolvePGliteConfig()`.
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
export type PGliteConfig<E extends Extensions = {}> = ConfigKeys<E> &
  PGliteEnvOverrides<ConfigKeys<E>>

/**
 * The config a `PGliteWorker` instance is created from: the PGliteWorker
 * options plus the keys of {@link PGliteWorkerConfig}. `I` is the instance
 * its hooks and actions receive: the worker's by default. A host that may
 * create the instance some other way states its own.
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
   * Tasks to run on demand against this instance, which a development tool of
   * the host lists and runs. Each `run` receives `{ pg }` and runs in the tab.
   *
   * @example
   * ```ts
   * import type { PGliteWorkerConfig } from 'nuxt-pglite/core'
   *
   * export default {
   *   devtoolsActions: [
   *     {
   *       id: 'clear',
   *       label: 'Clear the test table',
   *       run: async ({ pg }) => (await pg.query('DELETE FROM test')).affectedRows,
   *     },
   *   ],
   * } satisfies PGliteWorkerConfig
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
 * that cannot be posted to a worker (`fs`, `parsers`, `serializers`).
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
> = WorkerConfigKeys<E, M, I> & PGliteEnvOverrides<WorkerConfigKeys<E, M, I>>

/**
 * Declares the config of a `PGlite` instance and infers its extensions, so
 * that `init`, `dispose` and the instance are typed with them. Returns the
 * config unchanged.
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

/** Options of `resolvePGliteConfig()`. `O` is the type of the plain options the instance takes. */
export interface ResolvePGliteConfigOptions<O = SerializablePGliteOptions> {
  /** The plain options, such as `dataDir`. The config's own keys win. */
  options?: O
  /** Picks the override to apply: `$development` when `true`, `$production` when `false`. Without it, none applies. */
  dev?: boolean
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
  // `never`: a worker config whose hooks take a `PGlite` is otherwise assignable to this one.
  config: (PGliteConfig<E> & { mainThreadExtensions?: never }) | undefined,
  options?: ResolvePGliteConfigOptions,
): ResolvedPGliteConfig<E>
export function resolvePGliteConfig<
  E extends Extensions = {},
  M extends Extensions = {},
  I = PGliteWorkerInstanceFor<{ mainThreadExtensions?: M }>,
>(
  // `never` on what a worker config leaves out: a `PGliteConfig` is otherwise assignable to it.
  config:
    | (PGliteWorkerConfig<E, M, I> & {
        [K in Exclude<keyof PGliteWorkerOptions, keyof ResolvedPGliteWorkerConfig>]?: never
      })
    | undefined,
  options?: ResolvePGliteConfigOptions<SerializablePGliteWorkerOptions>,
): ResolvedPGliteWorkerConfig<E, M, I>
export function resolvePGliteConfig(
  config: object | undefined,
  { options, dev }: ResolvePGliteConfigOptions<object> = {},
): object {
  const { $development, $production, ...own }: PGliteEnvOverrides<object> = config ?? {}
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
