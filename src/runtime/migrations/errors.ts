/** An applied migration whose file was edited or removed since. */
export interface MigrationDrift {
  name: string
  reason: 'edited' | 'removed'
}

/**
 * Thrown by `applyMigrations()` when a migration fails. Its transaction was
 * rolled back, so none of its statements and no tracking row are in the
 * database. The migrations after it did not run. `cause` holds the database
 * error.
 *
 * @example
 * ```ts
 * import { applyMigrations, MigrationError } from 'nuxt-pglite/migrations'
 *
 * try {
 *   await applyMigrations(pg, 'server/database/migrations')
 * } catch (error) {
 *   if (error instanceof MigrationError) {
 *     console.error(`Fix ${error.migration}:`, error.cause)
 *   }
 *   throw error
 * }
 * ```
 */
export class MigrationError extends Error {
  /** Name of the migration that failed. */
  readonly migration: string

  constructor(migration: string, options: { cause: unknown }) {
    const reason = options.cause instanceof Error ? options.cause.message : String(options.cause)

    super(`Migration ${migration} failed: ${reason}`, options)
    this.name = 'MigrationError'
    this.migration = migration
  }
}

/**
 * Thrown by `applyMigrations()`, before any migration runs, when applied
 * migrations were edited or removed since. Applied migrations never run
 * again, so the database no longer matches the files. Reset the local
 * database to apply the current files, or restore the original files.
 *
 * @example
 * ```ts
 * import { applyMigrations, MigrationDriftError } from 'nuxt-pglite/migrations'
 *
 * try {
 *   await applyMigrations(pg, 'server/database/migrations')
 * } catch (error) {
 *   if (error instanceof MigrationDriftError) {
 *     for (const { name, reason } of error.details) console.warn(`${name}: ${reason}`)
 *   }
 *   throw error
 * }
 * ```
 */
export class MigrationDriftError extends Error {
  /** Each drifted migration, with whether its file was `edited` or `removed`. */
  readonly details: MigrationDrift[]

  constructor(details: MigrationDrift[]) {
    super(
      [
        'Applied migrations no longer match their files:',
        ...details.map(({ name, reason }) => `  - ${name}: ${reason}`),
        'Applied migrations never run again: reset the local database to apply the current files.',
      ].join('\n'),
    )
    this.name = 'MigrationDriftError'
    this.details = details
  }
}
