import type { Extensions } from '@electric-sql/pglite'
// Types only: nothing of vitest is loaded at runtime.
import type { TestProject } from 'vitest/node'

import { createTestDatabase } from './database'
import type { TestDatabaseOptions, TestSocketOptions } from './database'

declare module 'vitest' {
  interface ProvidedContext {
    /**
     * The database `definePGliteGlobalSetup()` serves for the run.
     *
     * @example
     * ```ts
     * import { inject } from 'vitest'
     *
     * const { url, env } = inject('pglite')
     * ```
     */
    pglite: { url: string; env: Record<string, string> }
  }
}

/** Options of `definePGliteGlobalSetup()`: those of `createTestDatabase()`, with the socket always on. */
export interface PGliteGlobalSetupOptions<E extends Extensions = {}> extends Omit<
  TestDatabaseOptions<E>,
  'socket'
> {
  /**
   * Socket options. Test files run in workers, which reach the database
   * through the socket only, so you cannot turn it off.
   * @default true
   */
  socket?: true | TestSocketOptions
}

type GlobalSetupProject = Pick<TestProject, 'provide'> & {
  config: Pick<TestProject['config'], 'root'>
}

/**
 * Returns a Vitest `globalSetup` that creates one database for the whole run,
 * serves it over a socket and closes it once the run ends.
 *
 * - It sets the socket's variables, such as `DATABASE_URL`, before the test
 *   workers start, so they inherit them. Pass `exportEnv: false` to skip.
 * - `inject('pglite')` returns `{ url, env }` in the tests.
 * - A relative `config` resolves from the Vitest project's root, unless you
 *   set `rootDir`.
 *
 * @example
 * ```ts
 * // test/pglite.setup.ts
 * import { definePGliteGlobalSetup } from 'nuxt-pglite/testing/vitest'
 *
 * export default definePGliteGlobalSetup({ config: 'server/pglite.config' })
 * ```
 *
 * @example
 * ```ts
 * // vitest.config.ts
 * import { defineConfig } from 'vitest/config'
 *
 * export default defineConfig({
 *   test: { globalSetup: ['./test/pglite.setup.ts'] },
 * })
 * ```
 */
export function definePGliteGlobalSetup<E extends Extensions = {}>(
  options: PGliteGlobalSetupOptions<E> = {},
): (project: GlobalSetupProject) => Promise<() => Promise<void>> {
  return async (project) => {
    const db = await createTestDatabase<E>({
      ...options,
      rootDir: options.rootDir ?? project.config.root,
      socket: options.socket ?? true,
    })
    project.provide('pglite', { url: db.url!, env: db.env })
    return () => db.close()
  }
}
