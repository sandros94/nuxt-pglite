import { drizzle } from 'drizzle-orm/node-postgres'
import { useNitroHooks } from 'nitro/app'
import type { RequestEvent } from 'nuxt/server'
import { Client, Pool } from 'pg'

import { relations } from '../database/relations'
import * as schema from '../database/schema'

function connect(client: Client | Pool) {
  return drizzle({ client, relations })
}

export type DB = ReturnType<typeof connect>

declare module 'nuxt/schema' {
  interface RequestEventContext {
    db?: Promise<DB>
  }
}

let nodeDB: DB | undefined
let env: Promise<Partial<Cloudflare.Env> | undefined> | undefined

async function connectRequest() {
  if (!import.meta.dev) {
    env ??= import('cloudflare:workers').then(
      (m) => m.env,
      () => undefined,
    )
  }

  const worker = await env
  const url = worker?.HYPERDRIVE?.connectionString ?? process.env.DATABASE_URL
  if (!url) {
    throw new Error('No database: neither a HYPERDRIVE binding nor DATABASE_URL is set.')
  }

  // Workers can't reuse a socket across requests. Hyperdrive pools connections to Postgres.
  if (worker) {
    const client = new Client({ connectionString: url })
    await client.connect()
    return connect(client)
  }

  if (nodeDB) return nodeDB

  const pool = new Pool({ connectionString: url })
  pool.on('error', (error) => {
    console.warn('An idle Postgres connection closed:', error.message)
  })
  useNitroHooks().hook('close', () => pool.end())

  nodeDB = connect(pool)
  return nodeDB
}

export function useDB(event: Pick<RequestEvent, 'context'>): Promise<DB> {
  return (event.context.db ??= connectRequest())
}

export const tables = schema
