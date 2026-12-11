import type { Extensions, PGlite, PGliteInterfaceExtensions } from '@electric-sql/pglite'

import type { PGliteAction } from '../core/actions'
import type {
  PGliteWorkerConfig,
  PGliteWorkerInstanceFor,
  ResolvedPGliteWorkerConfig,
} from '../core/config'

declare global {
  // oxlint-disable-next-line typescript/no-namespace -- an interface the module augments, as `NodeJS.ProcessEnv` is
  namespace NuxtPGlite {
    /**
     * Where the in-browser instance runs. Left empty, it runs in a worker.
     * With `pglite.app.worker` off, the module declares `worker: false` here,
     * which types the instance as a `PGlite` in the tab.
     */
    // oxlint-disable-next-line typescript/no-empty-object-type
    interface App {}
  }
}

/**
 * The type of the in-browser instance a config creates in the tab, without a
 * worker. `extensions` and `mainThreadExtensions` both add their namespaces.
 */
export type MainThreadInstanceFor<
  C extends { extensions?: Extensions; mainThreadExtensions?: Extensions },
> = PGlite &
  PGliteInterfaceExtensions<C['extensions']> &
  PGliteInterfaceExtensions<C['mainThreadExtensions']>

/**
 * The type of the in-browser instance a config creates: a `PGliteWorker` with
 * the namespaces of its `mainThreadExtensions`. With `pglite.app.worker` off
 * it is a `PGlite` in the tab, with the namespaces of its `extensions` too.
 */
export type PGliteAppInstanceFor<
  C extends { extensions?: Extensions; mainThreadExtensions?: Extensions },
> = NuxtPGlite.App extends { worker: false } ? MainThreadInstanceFor<C> : PGliteWorkerInstanceFor<C>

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
export type PGliteAppConfig<
  E extends Extensions = {},
  M extends Extensions = {},
> = PGliteWorkerConfig<E, M, PGliteAppInstanceFor<{ extensions?: E; mainThreadExtensions?: M }>>

/** The config the in-browser instance is created from, with the instance its hooks receive. */
export type ResolvedPGliteAppConfig<
  E extends Extensions = {},
  M extends Extensions = {},
> = ResolvedPGliteWorkerConfig<
  E,
  M,
  PGliteAppInstanceFor<{ extensions?: E; mainThreadExtensions?: M }>
>

/** The type of `#pglite/app-config` for what the app's config file exports. */
export type ResolvedPGliteAppConfigOf<C> = ResolvedPGliteAppConfig<
  C extends { extensions?: infer E extends Extensions } ? E : {},
  C extends { mainThreadExtensions?: infer M extends Extensions } ? M : {}
>

/** What the `run` of an app action receives. */
export interface PGliteAppActionContext<E extends Extensions = {}, M extends Extensions = {}> {
  pg: PGliteAppInstanceFor<{ extensions?: E; mainThreadExtensions?: M }>
}

/**
 * An action that runs in the tab against the in-browser instance, listed in
 * the `devtoolsActions` of the app's `pglite.config.ts`. `E` and `M` are the
 * types of the `extensions` and `mainThreadExtensions` its `run` uses on `pg`.
 *
 * @example
 * ```ts
 * import type { live } from '@electric-sql/pglite/live'
 * import type { PGliteAppAction } from 'nuxt-pglite'
 *
 * const watch: PGliteAppAction<{}, { live: typeof live }> = {
 *   id: 'watch',
 *   label: 'Watch the items',
 *   run: async ({ pg }) => (await pg.live.query('SELECT * FROM items')).initialResults.rows,
 * }
 * ```
 */
export type PGliteAppAction<E extends Extensions = {}, M extends Extensions = {}> = PGliteAction<
  PGliteAppActionContext<E, M>
>

/**
 * Declares the in-browser instance's config and types `usePGlite()` with its
 * `mainThreadExtensions`. Returns the config unchanged.
 *
 * It is a global in `pglite.config.ts`, in the app directory: use it there
 * without an import. The default export follows the rules of
 * `definePGliteServerConfig()`, and plain values such as `dataDir` go in
 * `nuxt.config`, as `pglite.app.options`.
 *
 * - In `init`, use the `pg` it receives: `usePGlite()` never resolves there.
 * - Write `init` to run more than once (`IF NOT EXISTS`): each tab that
 *   creates the instance runs it.
 * - In `init` and `dispose`, read `runtimeConfig.public`: `runtimeConfig`
 *   holds what Nuxt exposes in the browser.
 * - Flush or clean up in `dispose`. It runs on `pglite.close()`.
 * - Put what only `nuxt dev` runs in `$development`, and what only a build
 *   runs in `$production`. A build drops the other override, with the imports
 *   only that override uses.
 * - List the tasks to run from Nuxt DevTools in `devtoolsActions`. They run in
 *   the tab, and a build leaves them out.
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
export function definePGliteAppConfig<E extends Extensions = {}, M extends Extensions = {}>(
  config: PGliteAppConfig<E, M>,
): PGliteAppConfig<E, M> {
  return config
}
