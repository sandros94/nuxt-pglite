/**
 * `nuxt-pglite/migrations`: applies a folder of SQL migrations as Netlify
 * Database does at deploy time, to PGlite or, through `fromPool()`, to a `pg`
 * pool. Node.js only.
 */
export { applyMigrations } from './apply'
export type { ApplyMigrationsOptions, MigrationLogger } from './apply'
export { MigrationDriftError, MigrationError } from './errors'
export type { MigrationDrift } from './errors'
export { fromPool } from './executor'
export type { MigrationExecutor, PoolClientLike, PoolLike } from './executor'
export { readMigrations } from './files'
export type { MigrationFile } from './files'
