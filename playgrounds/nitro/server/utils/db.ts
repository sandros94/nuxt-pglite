import { drizzle } from 'drizzle-orm/node-postgres'
import { useNitroHooks } from 'nitro/app'
import { Pool } from 'pg'

import { relations } from '../database/relations'
import * as schema from '../database/schema'

function createDB() {
  const url = process.env.DATABASE_URL
  if (!url) {
    throw new Error('No database: DATABASE_URL is not set.')
  }

  const pool = new Pool({ connectionString: url })
  pool.on('error', (error) => {
    console.warn('An idle Postgres connection closed:', error.message)
  })
  useNitroHooks().hook('close', () => pool.end())

  return drizzle({ client: pool, relations })
}

export type DB = ReturnType<typeof createDB>

let db: DB | undefined

export function useDB() {
  return (db ??= createDB())
}

export const tables = schema
