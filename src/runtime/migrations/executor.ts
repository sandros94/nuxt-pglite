/** The database `applyMigrations()` runs against. A PGlite instance fits as is. Wrap a `pg` pool with `fromPool()`. */
export interface MigrationExecutor {
  /** Runs a SQL text of one or more statements, without parameters. */
  exec(sql: string): Promise<unknown>
  /** Runs one statement. `T` types its rows, as in PGlite's `query`. */
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
  /** Runs `fn` in a transaction, committed when it resolves and rolled back when it throws. */
  transaction<T>(fn: (tx: Pick<MigrationExecutor, 'exec' | 'query'>) => Promise<T>): Promise<T>
}

/** A connection checked out of a {@link PoolLike}, such as a `pg` `PoolClient`. */
export interface PoolClientLike {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>
  /** Returns the connection to the pool. With `true`, discards it instead. */
  release(destroy?: boolean): void
}

/** A connection pool, such as a `pg` `Pool`. */
export interface PoolLike {
  connect(): Promise<PoolClientLike>
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>
}

type Queryable = Pick<PoolLike, 'query'>

/**
 * Wraps a `pg` pool for `applyMigrations()`, to apply the migrations to a Postgres server, such as in CI or through the development socket. Each transaction runs on one connection of the pool.
 *
 * @example
 * ```ts
 * import { applyMigrations, fromPool } from 'nuxt-pglite/migrations'
 * import { Pool } from 'pg'
 *
 * const connectionString = process.env.DATABASE_URL
 * if (!connectionString) throw new Error('Set DATABASE_URL for the migration job.')
 *
 * const pool = new Pool({ connectionString })
 * pool.on('error', (error) => {
 *   console.warn('An idle Postgres connection closed:', error.message)
 * })
 *
 * try {
 *   await applyMigrations(fromPool(pool), 'server/database/migrations')
 * } finally {
 *   await pool.end()
 * }
 * ```
 */
export function fromPool(pool: PoolLike): MigrationExecutor {
  return {
    ...bind(pool),

    async transaction(fn) {
      const client = await pool.connect()
      // A connection that cannot even roll back is in an unknown state.
      let broken = false

      try {
        await client.query('BEGIN')
        const result = await fn(bind(client))
        await client.query('COMMIT')

        return result
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {
          broken = true
        })

        throw error
      } finally {
        client.release(broken)
      }
    },
  }
}

function bind(target: Queryable): Pick<MigrationExecutor, 'exec' | 'query'> {
  return {
    // No values: `pg` then uses the simple query protocol, which runs every statement in the text. With values it accepts a single one.
    exec: (sql) => target.query(sql),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    query: async (sql, params) => (await target.query(sql, params)) as { rows: never[] },
  }
}
