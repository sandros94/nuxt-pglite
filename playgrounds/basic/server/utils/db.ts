import { drizzle as drizzlePostgres } from 'drizzle-orm/node-postgres'
import { drizzle as drizzlePGlite } from 'drizzle-orm/pglite'

import { relations } from '../database/relations'
import * as schema from '../database/schema'

import { usePGlite } from '#pglite/server'

/**
 * `DATABASE_URL` comes from the development socket in `nuxt dev` and from the
 * environment in production.
 */
async function createDB() {
  const url = process.env.DATABASE_URL
  if (url) {
    return drizzlePostgres(url, { relations })
  }
  return drizzlePGlite({ client: await usePGlite(), relations })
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
