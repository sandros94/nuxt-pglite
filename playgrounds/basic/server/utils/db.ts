import { drizzle as drizzlePostgres } from 'drizzle-orm/node-postgres'
import { drizzle as drizzlePGlite } from 'drizzle-orm/pglite'
import { Pool } from 'pg'

import { relations } from '../database/relations'
import * as schema from '../database/schema'

import { usePGlite } from '#pglite/server'

/** `DATABASE_URL` comes from the development socket in `nuxt dev` and from the environment in production. */
async function createDB() {
  const url = process.env.DATABASE_URL
  if (!url) return drizzlePGlite({ client: await usePGlite(), relations })

  const pool = new Pool({ connectionString: url })
  pool.on('error', (error) => {
    console.warn('An idle Postgres connection closed:', error.message)
  })
  useNitroApp().hooks?.hook('close', () => pool.end())

  return drizzlePostgres({ client: pool, relations })
}

let db: ReturnType<typeof createDB> | undefined

export function useDB() {
  db ??= createDB().catch((error: unknown) => {
    db = undefined
    throw error
  })
  return db
}

export { sql, eq, and, or } from 'drizzle-orm'

export const tables = schema
export { schema }
