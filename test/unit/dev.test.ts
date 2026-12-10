import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useLogger, useTerminal } from '@nuxt/kit'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { collectSocketActions, devtoolsState, resolveKitClient } from '../../src/dev'
import type { PGliteSocketAction } from '../../src/types'

const noop = () => {}

function fakeSocket() {
  return {
    config: { devtoolsActions: [{ id: 'count', label: 'Count', run: noop }] },
    dataDir: '/tmp/pglite',
    env: { DATABASE_URL: 'postgres://127.0.0.1:5433/postgres' },
    failure: undefined,
    reset: vi.fn<() => Promise<void>>(async () => {}),
    server: { url: 'postgres://127.0.0.1:5433/postgres', connections: 2 },
  }
}

const options = {
  server: { enabled: false, options: {}, eager: false },
  app: { enabled: false, options: {}, eager: false, worker: true },
}

describe('collectSocketActions', () => {
  const studio: PGliteSocketAction = { id: 'studio', label: 'Studio', run: noop }

  it("puts the module's reset before the configured actions", async () => {
    const socket = fakeSocket()
    const actions = collectSocketActions(socket, { devtoolsActions: [studio] })
    expect(actions.map(({ id }) => id)).toEqual(['reset-database', 'studio'])

    await actions[0]?.run({
      socketUrl: socket.server.url,
      env: socket.env,
      terminals: undefined,
      terminal: useTerminal(),
      logger: useLogger('nuxt-pglite'),
    })
    expect(socket.reset).toHaveBeenCalledOnce()
  })

  it('has none without the socket, whose URL they need', () => {
    expect(collectSocketActions(undefined, { devtoolsActions: [studio] })).toEqual([])
  })
})

describe('devtoolsState', () => {
  it('lists the socket actions under the socket, with their side', () => {
    const socket = fakeSocket()
    const socketActions = collectSocketActions(socket, {
      devtoolsActions: [{ id: 'studio', label: 'Studio', description: 'Opens it', run: noop }],
    })
    const state = devtoolsState({
      options,
      target: 'socket',
      socket,
      socketActions,
    })

    expect(state.socket).toEqual({
      url: socket.server.url,
      connections: 2,
      env: socket.env,
      actions: [
        expect.objectContaining({ id: 'reset-database', side: 'socket' }),
        { id: 'studio', label: 'Studio', description: 'Opens it', side: 'socket' },
      ],
    })
    expect(state.server.instance?.actions).toEqual([
      { id: 'count', label: 'Count', side: 'server' },
    ])
    expect(JSON.parse(JSON.stringify(state))).toEqual(state)
  })

  it('has no socket entry while the socket is off', () => {
    const state = devtoolsState({
      options,
      target: undefined,
      socket: undefined,
      socketActions: [],
    })
    expect(state.socket).toBeUndefined()
  })
})

describe('resolveKitClient', () => {
  let apps: string

  beforeAll(async () => {
    apps = await mkdtemp(join(tmpdir(), 'nuxt-pglite-kit-client-'))
    await mkdir(join(apps, 'without/node_modules'), { recursive: true })
    await addPackage(join(apps, 'devtools-3/node_modules/@nuxt/devtools'), { '.': './module.mjs' })

    const devtools = join(apps, 'devtools-4/node_modules/@nuxt/devtools')
    await addPackage(devtools, { '.': './module.mjs' })
    await addPackage(join(devtools, 'node_modules/@vitejs/devtools-kit'), {
      './client': './client.js',
    })
  })

  afterAll(() => rm(apps, { recursive: true }))

  it("finds the client next to the app's own DevTools", async () => {
    const client = await resolveKitClient([join(apps, 'devtools-4/node_modules')])

    expect(client).toBe(
      join(
        apps,
        'devtools-4/node_modules/@nuxt/devtools/node_modules/@vitejs/devtools-kit/client.js',
      ),
    )
  })

  it.each([
    ['an app without DevTools', 'without'],
    ['an app on a DevTools that has no such client', 'devtools-3'],
  ])('finds none in %s', async (_, app) => {
    expect(await resolveKitClient([join(apps, app, 'node_modules')])).toBeUndefined()
  })
})

async function addPackage(dir: string, exports: Record<string, string>) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module', exports }))
  await Promise.all(Object.values(exports).map((file) => writeFile(join(dir, file), '')))
}
