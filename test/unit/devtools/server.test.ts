import { describe, expect, it, vi } from 'vitest'

import type { DatabaseHandler } from '../../../src/runtime/devtools/commands'
import type { PGliteClass } from '../../../src/runtime/core/instance'
import { createServerDatabase } from '../../../src/runtime/devtools/server'
import { createDatabaseEndpoint } from '../../../src/runtime/devtools/transfer'
import { resolvePGliteConfig } from '../../../src/runtime/core/config'

const restore = { type: 'restore', name: 'review', format: 'sql', size: 3 }
const download = { type: 'backup', format: 'snapshot' }
const state = { selected: 'default', branches: [] }

function request(ticket: unknown, body?: Blob) {
  if (
    !ticket ||
    typeof ticket !== 'object' ||
    !('token' in ticket) ||
    typeof ticket.token !== 'string'
  )
    throw new Error('No ticket')
  return new Request('http://localhost/__pglite/server', {
    method: 'PUT',
    headers: { authorization: `Bearer ${ticket.token}` },
    body,
  })
}

async function view(endpoint: ReturnType<typeof createDatabaseEndpoint>) {
  const result = await endpoint.command(async () => state, { type: 'list' })
  if (!('revision' in result) || typeof result.revision !== 'string')
    throw new Error('Missing selection revision')
  return result.revision
}

describe('server database transfers', () => {
  it('checks the displayed selection at execution, including previously granted transfers', async () => {
    const endpoint = createDatabaseEndpoint()
    const revision = await view(endpoint)
    const run = vi.fn<DatabaseHandler>(async () => state)
    const upload = await endpoint.command(run, { ...restore, revision })
    const backup = await endpoint.command(run, { ...download, revision })
    const switching = endpoint.command(run, { type: 'switch', id: 'other', revision })
    const queued = endpoint.command(run, { type: 'fork', name: 'stale', revision })
    await switching
    await expect(queued).resolves.toMatchObject({
      error: expect.stringMatching(/selection changed/i),
    })
    for (const put of [request(backup), request(upload, new Blob(['ABC']))]) {
      expect(await (await endpoint.transfer(put)).json()).toMatchObject({
        error: expect.stringMatching(/selection changed/i),
      })
    }
    await expect(endpoint.command(run, { type: 'switch', id: 'default' })).resolves.toHaveProperty(
      'error',
    )
    expect(run).toHaveBeenCalledTimes(1)
    expect(await view(endpoint)).not.toBe(revision)
  })

  it('does not expire another tab when a switch fails, but invalidates a same-ID replacement', async () => {
    const endpoint = createDatabaseEndpoint()
    const revision = await view(endpoint)
    await endpoint.command(async () => ({ error: 'failed' }), {
      type: 'switch',
      id: 'other',
      revision,
    })
    expect(await view(endpoint)).toBe(revision)
    const ticket = await endpoint.command(async () => state, {
      type: 'replace',
      id: 'default',
      format: 'sql',
      size: 3,
      revision,
    })
    await endpoint.transfer(request(ticket, new Blob(['ABC'])))
    expect(await view(endpoint)).not.toBe(revision)
  })

  it('waits for running work and rejects stale callers after reset or a server restart', async () => {
    const endpoint = createDatabaseEndpoint()
    const revision = await view(endpoint)
    const { promise, resolve } = Promise.withResolvers<void>()
    const order: string[] = []
    const query = endpoint.selected(revision, async () => {
      await promise
      order.push('query')
      return { ok: true }
    })
    const reset = endpoint.selected(
      revision,
      async () => {
        order.push('reset')
        return { ok: true }
      },
      'reset',
    )
    const action = vi.fn<() => Promise<{ ok: boolean }>>(async () => ({ ok: true }))
    const queued = endpoint.selected(revision, action)
    resolve()
    await Promise.all([query, reset])
    expect(order).toEqual(['query', 'reset'])
    await expect(queued).resolves.toMatchObject({ ok: false })
    await expect(createDatabaseEndpoint().selected(revision, action)).resolves.toMatchObject({
      ok: false,
    })
    expect(action).not.toHaveBeenCalled()
    await expect(endpoint.selected(await view(endpoint), action)).resolves.toEqual({ ok: true })
  })

  it('refuses malformed transfers before reaching the owner', async () => {
    const run = vi.fn<DatabaseHandler>()
    const endpoint = createDatabaseEndpoint()
    const revision = await view(endpoint)
    for (const input of [
      null,
      { type: 'switch', dataDir: 'db' },
      { type: 'remove', id: 1 },
      { type: 'backup', format: 'tar' },
      ...[0, -1, 0.1, '1', undefined, Infinity].map((size) => ({ ...restore, size })),
    ]) {
      await expect(endpoint.command(run, input && { ...input, revision })).resolves.toMatchObject({
        error: expect.stringMatching(/invalid database operation/i),
      })
    }
    expect(run).not.toHaveBeenCalled()
  })

  it('authorizes one exact operation once, without trusting paths, command overrides or filenames', async () => {
    const endpoint = createDatabaseEndpoint()
    const run = vi.fn<DatabaseHandler>(async (command) => {
      expect(command).toEqual({
        type: 'restore',
        name: 'review',
        backup: { format: 'sql', file: expect.any(Blob) },
      })
      expect(command.type === 'restore' && (await command.backup.file.text())).toBe('ABC')
      return state
    })
    const ticket = await endpoint.command(run, {
      ...restore,
      revision: await view(endpoint),
      path: '/db',
      extensions: {},
    })
    const file = new Blob(['ABC'])
    expect((await endpoint.transfer(request({ token: 'other' }, file))).status).toBe(401)
    expect(run).not.toHaveBeenCalled()
    const result = await endpoint.transfer(request(ticket, file))
    expect(await result.json()).toEqual(state)
    expect((await endpoint.transfer(request(ticket, file))).status).toBe(401)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('rejects expired grants and incomplete or oversized bodies without importing them', async () => {
    const endpoint = createDatabaseEndpoint(3)
    const run = vi.fn<DatabaseHandler>()
    const upload = { ...restore, revision: await view(endpoint) }
    vi.useFakeTimers()
    try {
      const ticket = await endpoint.command(run, upload)
      vi.advanceTimersByTime(61000)
      expect((await endpoint.transfer(request(ticket))).status).toBe(401)
    } finally {
      vi.useRealTimers()
    }
    for (const body of ['A', 'ABCD']) {
      const ticket = await endpoint.command(run, upload)
      expect((await endpoint.transfer(request(ticket, new Blob([body])))).ok).toBe(false)
    }
    expect(run).not.toHaveBeenCalled()
  })

  it('checks a configured limit before upload and against the actual exported file', async () => {
    const endpoint = createDatabaseEndpoint(2)
    const run = vi.fn<DatabaseHandler>().mockResolvedValue({ file: new Blob(['ABC']) })
    const revision = await view(endpoint)
    await expect(endpoint.command(run, { ...restore, revision })).resolves.toHaveProperty('error')
    expect(run).not.toHaveBeenCalled()
    const ticket = await endpoint.command(run, { ...download, revision })
    expect((await endpoint.transfer(request(ticket))).status).toBe(413)
  })

  it('has no default limit and returns binary data above the old cap', async () => {
    const endpoint = createDatabaseEndpoint()
    const file = new Blob([new Uint8Array(32 * 1024 * 1024), new Uint8Array([0xff])])
    const run = vi.fn<DatabaseHandler>().mockResolvedValue({ file })
    const revision = await view(endpoint)
    await expect(
      endpoint.command(run, { ...restore, revision, size: 3 * 1024 ** 3 }),
    ).resolves.toHaveProperty('token')
    const ticket = await endpoint.command(run, { ...download, revision })
    const result = await endpoint.transfer(request(ticket))
    expect(result.headers.get('content-type')).toBe('application/octet-stream')
    expect(result.headers.get('cache-control')).toBe('no-store')
    const bytes = new Uint8Array(await result.arrayBuffer())
    expect(bytes.length).toBe(file.size)
    expect(bytes.at(-1)).toBe(0xff)
  })

  it('does not open a database when SQL export is unavailable', async () => {
    const engine = vi.fn<() => Promise<PGliteClass>>()
    const { run } = createServerDatabase(resolvePGliteConfig(undefined, { dev: true }), {
      rootDir: process.cwd(),
      engine,
    })
    const endpoint = createDatabaseEndpoint()
    const ticket = await endpoint.command(run, {
      type: 'backup',
      format: 'sql',
      revision: await view(endpoint),
    })
    const response = await endpoint.transfer(request(ticket))
    expect(await response.json()).toMatchObject({
      error: expect.stringMatching(/matching PGlite tools/),
    })
    expect(engine).not.toHaveBeenCalled()
  })
})
