/**
 * `nuxt-pglite/testing`: test databases built from the app's PGlite config.
 * For a Vitest global setup, see `nuxt-pglite/testing/vitest`.
 */
export { createTestDatabase } from './database'
export type { TestDatabase, TestDatabaseOptions, TestSocketOptions } from './database'
export { loadPGliteConfig } from './config'
export type { LoadPGliteConfigOptions } from './config'
