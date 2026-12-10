import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { createJiti } from 'jiti'

import { importServerConfig } from '../config/load'
import type { PGliteServerConfig } from '../core/config'

/**
 * Nuxt's default `extensions`, in order. Not imported from `@nuxt/kit`, which
 * this entry does not depend on.
 */
const EXTENSIONS = ['', '.mjs', '.js', '.cjs', '.mts', '.ts', '.cts', '.tsx', '.jsx']

/** Options of `loadPGliteConfig()`. */
export interface LoadPGliteConfigOptions {
  /**
   * Import aliases the config file uses, such as `~~` or `#shared`: name to
   * absolute path, as in `nuxt.options.alias`.
   */
  alias?: Record<string, string>

  /**
   * The directory a relative `path` resolves from: the app's root.
   * @default process.cwd()
   */
  rootDir?: string
}

/**
 * Loads the server instance's config file and returns what it exports, its
 * `$development` and `$production` overrides included.
 *
 * `path` resolves from `rootDir`, with or without extension. The file may use
 * `definePGliteServerConfig` without importing it, and TypeScript loads on
 * any runtime.
 *
 * @throws {Error} When no file exists at `path`, or the file holds a key it
 * does not take, such as `dataDir`.
 *
 * @example
 * ```ts
 * import { createPGliteProvider, resolvePGliteServerConfig } from 'nuxt-pglite/core'
 * import { loadPGliteConfig } from 'nuxt-pglite/testing'
 *
 * const config = await loadPGliteConfig('server/pglite.config')
 * const pglite = createPGliteProvider(
 *   resolvePGliteServerConfig(config, { options: { dataDir: 'memory://' } }),
 * )
 * const pg = await pglite.use()
 * ```
 */
export async function loadPGliteConfig(
  path: string,
  { alias, rootDir = process.cwd() }: LoadPGliteConfigOptions = {},
): Promise<PGliteServerConfig> {
  const file = await findConfigFile(isAbsolute(path) ? path : resolve(rootDir, path))
  /**
   * Uncached: what the file imports is read again when edited between two
   * loads in the same process (a watch run).
   */
  const jiti = createJiti(rootDir, { alias, moduleCache: false })

  return importServerConfig(file, jiti)
}

async function findConfigFile(path: string): Promise<string> {
  const found = await Promise.all(
    EXTENSIONS.map((extension) =>
      stat(path + extension).then(
        (stats) => (stats.isFile() ? path + extension : undefined),
        () => undefined,
      ),
    ),
  )
  const file = found.find((candidate) => candidate !== undefined)
  if (!file) {
    throw new Error(`[nuxt-pglite] No PGlite config file at ${path}.`)
  }
  return file
}
