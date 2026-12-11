import type { Extensions } from '@electric-sql/pglite'

import type { PGliteAction } from '../core/actions'
import type { PGliteConfig, PGliteInstanceFor, ResolvedPGliteConfig } from '../core/config'

/**
 * What the server's `pglite.config.ts` exports: the server instance's
 * extensions, its `init`, `dispose` and `devtoolsActions`, and the PGlite
 * options that hold something to import (`fs`, `loadDataDir`, `parsers`,
 * `serializers`). The file sits in the server directory. You set plain values
 * such as `dataDir` in `nuxt.config`, under `pglite.server.options`.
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
export type PGliteServerConfig<E extends Extensions = {}> = PGliteConfig<E>

/** The type of the server instance a config creates, extension namespaces included. */
export type PGliteServerInstanceFor<C extends { extensions?: Extensions }> = PGliteInstanceFor<C>

/** What the `run` of a server action receives. */
export interface PGliteServerActionContext<E extends Extensions = {}> {
  pg: PGliteInstanceFor<{ extensions?: E }>
}

/**
 * An action that runs against the server instance, listed in the
 * `devtoolsActions` of the server's `pglite.config.ts`. `E` is the type of
 * the extensions its `run` uses on `pg`.
 *
 * @example
 * ```ts
 * import type { PGliteServerAction } from 'nuxt-pglite'
 *
 * const seed: PGliteServerAction = {
 *   id: 'seed',
 *   label: 'Seed the items',
 *   description: 'Inserts three sample rows.',
 *   run: async ({ pg }) =>
 *     (await pg.query("INSERT INTO items (name) VALUES ('a'), ('b'), ('c')")).affectedRows,
 * }
 * ```
 */
export type PGliteServerAction<E extends Extensions = {}> = PGliteAction<
  PGliteServerActionContext<E>
>

/** The type of `#pglite/server-config` for what the server's config file exports. */
export type ResolvedPGliteServerConfigOf<C> = C extends { extensions?: infer E extends Extensions }
  ? ResolvedPGliteConfig<E>
  : ResolvedPGliteConfig

/**
 * Declares the server instance's config and types `usePGlite()` with its
 * extensions. Returns the config unchanged.
 *
 * It is a global in `pglite.config.ts`, in the server directory: use it there
 * without an import. Write the default export as
 * `export default definePGliteServerConfig({ … })` or as a plain object
 * literal. The build fails on any other default export, such as a variable or
 * another call, and on a spread or a computed key at the top level.
 *
 * The config takes no plain value such as `dataDir`. Set those in
 * `nuxt.config`, as `pglite.server.options`.
 *
 * - In `init`, use the `pg` it receives: `usePGlite()` rejects there.
 * - With the development socket on, list `nuxt-pglite` in `modules` after the
 *   modules whose runtime config keys `init` reads.
 * - Flush or clean up in `dispose`. It runs when the server shuts down and on
 *   `pglite.close()`. The development socket closes its instance without
 *   running it.
 * - Put what only `nuxt dev` runs in `$development`, and what only a build
 *   runs in `$production`. A build drops the other override, with the imports
 *   only that override uses.
 * - List the tasks to run from Nuxt DevTools or the `nuxt dev` terminal in
 *   `devtoolsActions`. A build leaves them out.
 *
 * @example
 * ```ts
 * // server/pglite.config.ts
 * export default definePGliteServerConfig({
 *   init: (pg) => pg.exec('CREATE TABLE IF NOT EXISTS visits (id serial PRIMARY KEY)'),
 * })
 * ```
 */
/* @__NO_SIDE_EFFECTS__ */
export function definePGliteServerConfig<E extends Extensions = {}>(
  config: PGliteServerConfig<E>,
): PGliteServerConfig<E> {
  return config
}
