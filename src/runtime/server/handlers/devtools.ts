import { defineEventHandler, getRequestHeader, readBody } from 'nuxt/server'

import { describeInstance, runAction, runQuery } from '../../core/actions'
import { resolveServerConfig, serverDatabase, usePGlite } from '../utils/pglite'
import { createDatabaseEndpoint } from '../../devtools/transfer'
import { development, devSecret } from '#pglite/server-config'

const database = createDatabaseEndpoint(development?.maxTransferBytes)

/** Only a trusted RPC can request a single-use file transfer. All other calls require the Nuxt process secret. */
export default defineEventHandler(async (event) => {
  if (event.req.method === 'PUT') return database.transfer(event.req)

  // Compares every character, so the time it takes does not tell how much of a guess matched.
  const expected = `Bearer ${devSecret}`
  const given = getRequestHeader(event, 'authorization') ?? ''
  let difference = devSecret ? given.length ^ expected.length : 1
  for (let index = 0; index < expected.length; index++) {
    difference |= given.charCodeAt(index) ^ expected.charCodeAt(index)
  }

  if (difference !== 0) {
    return new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer' } })
  }

  const config = resolveServerConfig()
  if (event.req.method !== 'POST') {
    return describeInstance(config, 'server')
  }

  const body = await readBody<{
    query?: unknown
    action?: unknown
    database?: unknown
    revision?: unknown
  }>(event)
  const owner = serverDatabase()
  if (body?.database !== undefined) return database.command(owner, body.database)
  const query = body?.query
  const action = body?.action
  if (typeof query === 'string') {
    const run = () => runQuery(usePGlite, query)
    return owner ? database.selected(body.revision, run) : run()
  }
  if (typeof action === 'string') {
    const run = () =>
      runAction(config.devtoolsActions, 'server', action, async () => ({ pg: await usePGlite() }))
    return owner ? database.selected(body.revision, run) : run()
  }
  return { ok: false, error: 'Expected `{ query }` or `{ action }`.' }
})
