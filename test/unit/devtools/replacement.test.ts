import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDiskBranches } from '../../../src/runtime/devtools/disk'
import { createBranchProvider } from '../../../src/runtime/devtools/selection'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nuxt-pglite-replace-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const sql = (value: number) => ({
  format: 'sql' as const,
  file: new Blob([`CREATE TABLE t(v int); INSERT INTO t VALUES (${value})`]),
})

const read = async (pg: PGlite) => (await pg.query('SELECT v FROM t')).rows

function setup(dataDir: string) {
  const store = createDiskBranches(root, dataDir)
  const init = vi.fn<(pg: PGlite) => Promise<void>>(async () => {})
  const db = createBranchProvider(store, {
    create: (path = dataDir, loadDataDir) => PGlite.create({ dataDir: path, loadDataDir }),
    init,
  })
  return { db, store, init }
}

describe('replacing the selected database', () => {
  it('keeps the original selected and usable if another owner cannot release the database', async () => {
    const path = join(root, 'db')
    const store = createDiskBranches(root, path)
    const db = createBranchProvider(store, {
      create: () => PGlite.create(path),
      deactivate: async () => {
        throw new Error('Busy')
      },
    })
    try {
      const old = await db.use()
      await expect(db.replace('default', sql(7), { PGlite })).rejects.toThrow('Busy')
      expect(await store.read()).toEqual({ selected: 'default', branches: [] })
      expect(await db.use()).toBe(old)
      expect(old.closed).toBe(false)
    } finally {
      await db.close()
    }
  })

  it('blocks a restart between moving the original and installing its replacement', async () => {
    const path = join(root, 'db')
    const { db, store } = setup(path)
    const old = await db.use()
    await old.exec('CREATE TABLE t(v int); INSERT INTO t VALUES (8)')
    const replace = store.replace.bind(store)
    store.replace = (id, operations) =>
      replace(id, {
        ...operations,
        async install() {
          const restart = setup(path)
          const state = await restart.store.read()
          expect(state.selected).toBeNull()
          expect(state.branches).toHaveLength(1)
          const [copy] = state.branches
          expect(copy!.name).toBeNull()
          await expect(restart.db.use()).rejects.toThrow(/Choose a database/)
          await restart.db.manage({ type: 'recover', id: copy!.id, name: 'saved' })
          expect(restart.init).not.toHaveBeenCalled()
          await restart.db.manage({ type: 'switch', id: copy!.id })
          try {
            expect(await read(await restart.db.use())).toEqual([{ v: 8 }])
          } finally {
            await restart.db.close()
          }
          throw new Error('Interrupted')
        },
      })
    try {
      await expect(db.replace('default', sql(7), { PGlite })).rejects.toThrow('Interrupted')
      expect(await read(await db.use())).toEqual([{ v: 8 }])
    } finally {
      await db.close()
    }
  }, 30_000)

  it('keeps forks outside the configured .data directory during replacement', async () => {
    const path = join(root, '.data')
    const { db, store } = setup(path)
    try {
      await (await db.use()).exec('CREATE TABLE t(v int); INSERT INTO t VALUES (8)')
      const { branches } = await db.manage({ type: 'fork', name: 'before' })
      await db.replace('default', sql(7), { PGlite })
      expect(await read(await db.use())).toEqual([{ v: 7 }])
      expect(await store.read()).toEqual({ selected: 'default', branches })
      await db.manage({ type: 'switch', id: branches[0]!.id })
      expect(await read(await db.use())).toEqual([{ v: 8 }])
    } finally {
      await db.close()
    }
  }, 30_000)

  it('updates the configured directory and leaves no safety copy on success', async () => {
    const path = join(root, 'db')
    const { db, store } = setup(path)
    try {
      const old = await db.use()
      await old.exec('CREATE TABLE t(v int); INSERT INTO t VALUES(8)')
      await db.replace('default', sql(7), { PGlite })
      expect(old.closed).toBe(true)
      expect(await read(await db.use())).toEqual([{ v: 7 }])
      expect(await store.read()).toEqual({ selected: 'default', branches: [] })
    } finally {
      await db.close()
    }
    const reopened = await PGlite.create(path)
    try {
      expect(await read(reopened)).toEqual([{ v: 7 }])
    } finally {
      await reopened.close()
    }
  }, 30_000)

  it('preserves the original memory instance after invalid SQL, stale confirmation or failed init', async () => {
    const { db, init } = setup('memory://')
    try {
      const old = await db.use()
      await old.exec('CREATE TABLE t(v int); INSERT INTO t VALUES (8)')
      await expect(
        db.replace('default', { format: 'sql', file: new Blob(['invalid SQL']) }, { PGlite }),
      ).rejects.toMatchObject({ code: '42601' })
      await expect(db.replace('other', sql(7), { PGlite })).rejects.toThrow(/selection changed/)
      init.mockRejectedValueOnce(new Error('Cannot initialize'))
      await expect(db.replace('default', sql(7), { PGlite })).rejects.toThrow('Cannot initialize')
      expect(await db.use()).toBe(old)
      expect(await read(old)).toEqual([{ v: 8 }])
      await db.replace('default', sql(7), { PGlite })
      expect(await read(await db.use())).toEqual([{ v: 7 }])
      expect(old.closed).toBe(true)
      expect(await readdir(root)).toEqual([])
    } finally {
      await db.close()
    }
  }, 30_000)

  it('keeps a successful memory replacement when disposing the old owner fails', async () => {
    const store = createDiskBranches(root, 'memory://')
    const dispose = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('flush failed'))
    const db = createBranchProvider(store, {
      create: async (_, loadDataDir) => PGlite.create({ loadDataDir }),
      dispose,
    })
    try {
      const old = await db.use()
      const result = await db.replace('default', sql(7), { PGlite })
      expect(result).toMatchObject({
        selected: 'default',
        warning: expect.stringContaining('flush failed'),
      })
      expect(old.closed).toBe(true)
      expect(await read(await db.use())).toEqual([{ v: 7 }])
    } finally {
      await db.close()
    }
  })

  it('restores a named database on failed init and keeps its identity on successful replacement', async () => {
    const { db, store, init } = setup('memory://')
    try {
      const copy = await db.restore('work', sql(8), { PGlite })
      await db.manage({ type: 'switch', id: copy.id })
      init.mockRejectedValueOnce(new Error('Cannot initialize'))
      await expect(db.replace(copy.id, sql(7), { PGlite })).rejects.toThrow('Cannot initialize')
      expect(await read(await db.use())).toEqual([{ v: 8 }])
      await db.replace(copy.id, sql(7), { PGlite })
      expect(await read(await db.use())).toEqual([{ v: 7 }])
      expect(await store.read()).toEqual({ selected: copy.id, branches: [copy] })
      await writeFile(join(dirname(copy.dataDir), 'active.json'), '{')
      await expect(db.replace(copy.id, sql(6), { PGlite })).rejects.toThrow(/selection changed/)
    } finally {
      await db.close()
    }
  }, 30_000)
})
