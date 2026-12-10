import { defineEventHandler, getRequestHeader, readBody } from 'nuxt/server'

import { describeInstance, runAction, runQuery } from '../../core/actions'
import { resolveServerConfig, usePGlite } from '../utils/pglite'
import { devSecret } from '#pglite/server-config'

/**
 * Answers only the Nuxt process, which presents the secret of this `nuxt dev`
 * start. `GET` describes the instance, `POST { query }` runs SQL,
 * `POST { action }` runs a server action.
 */
export default defineEventHandler(async (event) => {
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

  const body = await readBody<{ query?: unknown; action?: unknown }>(event)
  if (typeof body?.query === 'string') {
    return runQuery(usePGlite, body.query)
  }
  if (typeof body?.action === 'string') {
    return runAction(config.devtoolsActions, 'server', body.action, async () => ({
      pg: await usePGlite(),
    }))
  }
  return { ok: false, error: 'Expected `{ query }` or `{ action }`.' }
})
