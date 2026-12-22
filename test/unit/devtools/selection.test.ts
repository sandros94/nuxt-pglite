import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { Client } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDiskBranches } from '../../../src/runtime/devtools/disk'
import { createBranchProvider } from '../../../src/runtime/devtools/selection'
import { createPGliteSocketServer } from '../../../src/runtime/socket/server'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nuxt-pglite-selection-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const open = (dataDir?: string, loadDataDir?: Blob) => PGlite.create({ dataDir, loadDataDir })

describe('development database selection', () => {
  it('opens the source before a cold fork and syncs the copy before terminating it', async () => {
    const events: string[] = []
    const store = createDiskBranches(root, 'memory://')
    const db = createBranchProvider(store, {
      create: async (path) => {
        const name = path ? 'copy' : 'source'
        events.push(`${name} ready`)
        return {
          closed: false,
          async dumpDataDir() {
            events.push('dump')
            return new Blob(['snapshot'])
          },
          async syncToFs() {
            events.push(`${name} synced`)
          },
          async close() {
            events.push(`${name} closed`)
          },
        }
      },
      init: () => events.push('init'),
    })
    await db.manage({ type: 'fork', name: 'work' })
    await db.close()
    expect(events).toEqual([
      'source ready',
      'init',
      'dump',
      'copy ready',
      'copy synced',
      'copy closed',
      'source closed',
    ])
  })

  it('shares a failed first use, then retries once for concurrent callers', async () => {
    const store = createDiskBranches(root, 'memory://')
    const create = vi.fn<typeof open>(open).mockRejectedValueOnce(new Error('Cannot open'))
    const db = createBranchProvider(store, { create })
    try {
      const first = await Promise.allSettled([db.use(), db.use()])
      expect(first.map(({ status }) => status)).toEqual(['rejected', 'rejected'])
      const [a, b] = await Promise.all([db.use(), db.use()])
      expect(a).toBe(b)
      expect(create).toHaveBeenCalledTimes(2)
    } finally {
      await db.close()
    }
  })

  it('serves no database until an explicit selection repairs damaged state', async () => {
    const store = createDiskBranches(root, 'memory://')
    const branch = await store.create('work', async (path) => {
      const pg = await open(path)
      await pg.exec('CREATE TABLE saved (v int); INSERT INTO saved VALUES (7)')
      await pg.close()
    })
    await writeFile(join(dirname(branch.dataDir), 'active.json'), '{')
    const server = await createPGliteSocketServer(null).listen()
    const init = vi.fn<() => void>()
    const create = vi.fn<typeof open>(open)
    const db = createBranchProvider(store, { create, init, activate: (pg) => server.serve(pg) })
    const url = server.url
    try {
      await expect(db.use()).rejects.toThrow(/Choose a database/)
      expect(await db.manage({ type: 'list' })).toMatchObject({
        selected: null,
        branches: [branch],
      })
      expect(create).not.toHaveBeenCalled()
      expect(init).not.toHaveBeenCalled()
      const refused = new Client(url)
      await expect(refused.connect()).rejects.toMatchObject({ code: '57P03' })
      await refused.end()
      await db.manage({ type: 'switch', id: branch.id })
      expect(init).toHaveBeenCalledTimes(1)
      const client = new Client(url)
      await client.connect()
      try {
        expect((await client.query('SELECT v FROM saved')).rows).toEqual([{ v: 7 }])
      } finally {
        await client.end()
      }
      expect((await store.read()).selected).toBe(branch.id)
    } finally {
      await server.close()
      await db.close()
    }
  })

  it('restores a trusted SQL file into a separate copy during recovery without opening the configured database', async () => {
    const store = createDiskBranches(root, 'memory://')
    await store.select(null)
    const init = vi.fn<() => void>()
    const create = vi.fn<typeof open>(open)
    const db = createBranchProvider(store, { create, init })
    const restore = (sql: string) =>
      db.restore('recovery', { format: 'sql', file: new Blob([sql]) }, { PGlite })
    try {
      await expect(restore('not valid SQL')).rejects.toMatchObject({ code: '42601' })
      expect(await store.read()).toEqual({ selected: null, branches: [] })
      expect(create).not.toHaveBeenCalled()
      const copy = await restore('CREATE TABLE saved(v int); INSERT INTO saved VALUES(7)')
      expect(init).not.toHaveBeenCalled()
      await expect(db.use()).rejects.toThrow(/Choose a database/)
      await db.manage({ type: 'switch', id: copy.id })
      expect(init).toHaveBeenCalledOnce()
      const backup = await db.backup({ format: 'snapshot' })
      const replay = await open(undefined, backup.file)
      try {
        expect((await replay.query('SELECT v FROM saved')).rows).toEqual([{ v: 7 }])
      } finally {
        await replay.close()
      }
    } finally {
      await db.close()
    }
  }, 30_000)

  it('recovers a label without implicitly selecting or initializing that copy', async () => {
    const store = createDiskBranches(root, 'memory://')
    const create = vi.fn<typeof open>(open)
    const db = createBranchProvider(store, { create })
    try {
      const {
        branches: [copy],
      } = await db.manage({ type: 'fork', name: 'work' })
      await db.close()
      if (!copy) throw new Error('Missing fork')
      await store.select(copy.id)
      await rm(`${copy.dataDir}.json`)
      create.mockClear()
      const state = await db.manage({ type: 'recover', id: copy.id, name: 'recovered' })
      expect(state.selected).toBeNull()
      await expect(db.use()).rejects.toThrow(/Choose a database/)
      expect(create).not.toHaveBeenCalled()
    } finally {
      await db.close()
    }
  })

  it('opens the destination before releasing the source, preserving the original on failed init', async () => {
    const store = createDiskBranches(root, 'memory://')
    const db = createBranchProvider(store, {
      create: open,
      init: async (pg) => {
        await pg.exec('CREATE TABLE greetings (v int)')
      },
    })
    try {
      const original = await db.use()
      const {
        branches: [branch],
      } = await db.manage({ type: 'fork', name: 'copy' })
      await expect(db.manage({ type: 'switch', id: branch!.id })).rejects.toMatchObject({
        code: '42P07',
      })
      expect(await db.use()).toBe(original)
      expect(original.closed).toBe(false)
      expect((await store.read()).selected).toBe('default')
    } finally {
      await db.close()
    }
  })

  it('reports the committed selection and a cleanup warning when the old dispose throws', async () => {
    const store = createDiskBranches(root, 'memory://')
    const dispose = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('flush failed'))
    const db = createBranchProvider(store, { create: open, dispose })
    try {
      const original = await db.use()
      const {
        branches: [copy],
      } = await db.manage({ type: 'fork', name: 'other' })
      const result = await db.manage({ type: 'switch', id: copy!.id })
      expect(result).toMatchObject({
        selected: copy!.id,
        warning: expect.stringMatching(/cleanup.*flush failed/i),
      })
      expect((await store.read()).selected).toBe(copy!.id)
      expect(original.closed).toBe(true)
      expect(await db.use()).not.toBe(original)
      expect(await db.manage({ type: 'list' })).not.toHaveProperty('warning')
    } finally {
      await db.close()
    }
  })

  it('never sends clients to a copy when persisting the selection fails', async () => {
    const store = createDiskBranches(root, 'memory://')
    const activate = vi.fn<(pg: PGlite) => Promise<void>>(async () => {})
    const db = createBranchProvider(store, { create: open, activate })
    try {
      const original = await db.use()
      const {
        branches: [copy],
      } = await db.manage({ type: 'fork', name: 'other' })
      vi.spyOn(store, 'select').mockRejectedValueOnce(new Error('Cannot save'))
      await expect(db.manage({ type: 'switch', id: copy!.id })).rejects.toThrow('Cannot save')
      expect(activate).toHaveBeenCalledOnce()
      expect(await db.use()).toBe(original)
      expect((await store.read()).selected).toBe('default')
    } finally {
      await db.close()
    }
  })

  it('rolls back selection and disposes the candidate when the socket cannot serve it', async () => {
    const store = createDiskBranches(root, 'memory://')
    const activate = vi.fn<(pg: PGlite) => Promise<void>>(async () => {})
    const dispose = vi.fn<(pg: PGlite) => void>()
    const db = createBranchProvider(store, { create: open, activate, dispose })
    try {
      const original = await db.use()
      const {
        branches: [copy],
      } = await db.manage({ type: 'fork', name: 'work' })
      activate.mockRejectedValueOnce(new Error('Cannot serve'))
      await expect(db.manage({ type: 'switch', id: copy!.id })).rejects.toThrow('Cannot serve')
      expect(activate).toHaveBeenLastCalledWith(original)
      expect(dispose).toHaveBeenCalledOnce()
      expect(dispose.mock.calls[0]?.[0].closed).toBe(true)
      expect(await db.use()).toBe(original)
      expect((await store.read()).selected).toBe('default')
    } finally {
      await db.close()
    }
    expect(dispose).toHaveBeenCalledTimes(2)
  })

  it('serializes switches with use and deletion and remembers the selection on restart', async () => {
    const store = createDiskBranches(root, 'memory://')
    const db = createBranchProvider(store, { create: open })
    const original = await db.use()
    await original.exec('CREATE TABLE t(v int); INSERT INTO t VALUES (1)')
    const {
      branches: [copy],
    } = await db.manage({ type: 'fork', name: 'other' })
    const id = copy!.id
    await original.exec('DELETE FROM t')
    try {
      const switching = db.manage({ type: 'switch', id })
      const next = db.use()
      const removal = db.manage({ type: 'remove', id })
      await expect(removal).rejects.toThrow(/inactive/)
      await switching
      expect(original.closed).toBe(true)
      expect((await (await next).query('SELECT * FROM t')).rows).toEqual([{ v: 1 }])
    } finally {
      await db.close()
    }
    const restarted = createBranchProvider(store, { create: open })
    try {
      expect((await (await restarted.use()).query('SELECT * FROM t')).rows).toEqual([{ v: 1 }])
    } finally {
      await restarted.close()
    }
  })
})
