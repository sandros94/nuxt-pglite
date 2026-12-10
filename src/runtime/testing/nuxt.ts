/**
 * `nuxt-pglite/testing/nuxt`: the options `nuxt.config` implies for a test
 * database. `nuxt-pglite/testing` itself needs no Nuxt.
 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findPath, loadNuxtConfig } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'

import type { TestDatabaseOptions } from './database'

/**
 * The module adds these while Nuxt runs. The two entries need no Nuxt, so a
 * config file that imports through them loads in a test as it is.
 */
const OWN_ALIASES = Object.fromEntries(
  ['core', 'migrations'].map((entry) => [
    `#pglite/${entry}`,
    fileURLToPath(new URL(`../${entry}`, import.meta.url)),
  ]),
)

/** Options of `loadNuxtTestOptions()`. */
export interface LoadNuxtTestOptionsOptions {
  /**
   * The Nuxt app's root directory, which holds `nuxt.config`.
   * @default process.cwd()
   */
  rootDir?: string
  /**
   * A Nuxt instance that is already loaded, such as the one `setup()` of
   * `@nuxt/test-utils` loads. `loadNuxtTestOptions()` reads the options from
   * it, as its modules left them, and ignores `rootDir`.
   * @experimental
   */
  nuxt?: Nuxt
}

/** What `loadNuxtTestOptions()` returns: options of `createTestDatabase()`. */
export interface NuxtTestOptions extends Required<
  Pick<TestDatabaseOptions, 'options' | 'runtimeConfig' | 'alias' | 'rootDir'>
> {
  /** Path of the server's config file. Unset when the app has none. */
  config?: string
}

/**
 * Reads the app's `nuxt.config`, with its `$test` key applied, and returns
 * what it implies for `createTestDatabase()`:
 *
 * - `config`: `pglite.config` in the app's server directory
 * - `options`: `pglite.server.options`
 * - `runtimeConfig`: as `nuxt.config` declares it
 * - `alias`: the aliases Nuxt defines from `nuxt.config`, with `#pglite/core`
 *   and `#pglite/migrations`
 * - `rootDir`
 *
 * It reads the config file alone and sets up no module. What another module
 * adds to the runtime config or to the aliases is not there, and neither is a
 * `NUXT_*` environment variable: pass those keys yourself, after the spread.
 *
 * With `nuxt`, it reads a loaded Nuxt instance instead, which holds what the
 * modules added. A `NUXT_*` environment variable is still not there.
 *
 * @example
 * ```ts
 * import { createTestDatabase } from 'nuxt-pglite/testing'
 * import { loadNuxtTestOptions } from 'nuxt-pglite/testing/nuxt'
 *
 * const db = await createTestDatabase(await loadNuxtTestOptions())
 * ```
 *
 * @example
 * ```ts
 * // test/pglite.setup.ts
 * import { loadNuxtTestOptions } from 'nuxt-pglite/testing/nuxt'
 * import { definePGliteGlobalSetup } from 'nuxt-pglite/testing/vitest'
 *
 * export default definePGliteGlobalSetup(await loadNuxtTestOptions())
 * ```
 *
 * @example
 * ```ts
 * // In an end-to-end suite of `@nuxt/test-utils`, from the Nuxt it loads
 * let db: TestDatabase | undefined
 * afterAll(() => db?.close())
 *
 * // Builds the app. The suite starts it, once the database has a URL.
 * await setup({ server: false })
 *
 * beforeAll(async () => {
 *   const options = await loadNuxtTestOptions({ nuxt: useTestContext().nuxt })
 *   db = await createTestDatabase({ ...options, socket: true, exportEnv: false })
 *   await startServer({ env: db.env })
 * })
 * ```
 */
export async function loadNuxtTestOptions({
  rootDir = process.cwd(),
  nuxt,
}: LoadNuxtTestOptionsOptions = {}): Promise<NuxtTestOptions> {
  const nuxtOptions = nuxt?.options ?? (await loadNuxtConfig({ cwd: rootDir, envName: 'test' }))
  const config = await findPath(join(nuxtOptions.serverDir, 'pglite.config'), {
    extensions: nuxtOptions.extensions,
  })

  return {
    config: config ?? undefined,
    options: readServerOptions(nuxtOptions),
    runtimeConfig: nuxtOptions.runtimeConfig,
    alias: { ...OWN_ALIASES, ...nuxtOptions.alias },
    rootDir: nuxtOptions.rootDir,
  }
}

// #region internal

/** `pglite.server.options` as written: the module keeps its defaults to itself. */
function readServerOptions(nuxtOptions: object): NuxtTestOptions['options'] {
  const { pglite } = nuxtOptions as {
    pglite?: { server?: { options?: NuxtTestOptions['options'] } }
  }

  return pglite?.server?.options ?? {}
}
