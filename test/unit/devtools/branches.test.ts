import { lstat, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createDiskBranches } from '../../../src/runtime/devtools/disk'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nuxt-pglite-branches-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function marker(dataDir: string) {
  await mkdir(dataDir)
  await writeFile(join(dataDir, 'PG_VERSION'), '18')
}

describe('local databases', () => {
  it('creates no files on discovery and scopes selections to the configured directory', async () => {
    const source = join(root, '.data', 'pglite')
    const store = createDiskBranches(root, source)
    expect(await store.read()).toEqual({ selected: 'default', branches: [] })
    expect(await readdir(root)).toEqual([])
    const a = await store.create('feature/a', marker)
    const b = await store.create('feature/b', marker)
    await store.select(a.id)
    expect(await createDiskBranches(root, join(root, 'other')).read()).toEqual({
      selected: 'default',
      branches: [],
    })
    const reopened = createDiskBranches(root, `file://${source}`)
    expect(await reopened.read()).toEqual({
      selected: a.id,
      branches: expect.arrayContaining([a, b]),
    })
    await expect(reopened.create('feature/a', marker)).rejects.toThrow(/already/)
    await expect(reopened.create('default', marker)).rejects.toThrow(/default/)
  })

  it('keeps every copy discoverable despite broken or missing metadata, without running init', async () => {
    const store = createDiskBranches(root, 'memory://')
    const saved = await store.create('checkout', async (dataDir) => {
      const db = await PGlite.create({ dataDir })
      try {
        await db.exec("CREATE TABLE books (title text); INSERT INTO books VALUES ('Dune')")
      } finally {
        await db.close()
      }
    })
    const other = await store.create('search', marker)
    await store.select(saved.id)
    const dir = dirname(saved.dataDir)
    await writeFile(join(dir, 'active.json'), '{')
    await rm(join(dir, `${saved.id}.json`))
    const reopened = createDiskBranches(root, undefined)
    const state = await reopened.read()
    expect(state.selected).toBeNull()
    expect(state.branches).toEqual(expect.arrayContaining([{ ...saved, name: null }, other]))
    await expect(reopened.select(saved.id)).rejects.toThrow(/recover/)
    await expect(reopened.remove(other.id, 'default')).rejects.toThrow(/inactive/)
    await reopened.select('default')
    await expect(reopened.remove(saved.id, 'default')).rejects.toThrow(/recover/)
    const recovered = await reopened.recover(saved.id, 'Recovered')
    expect(recovered.dataDir).toBe(saved.dataDir)
    const db = await PGlite.create({ dataDir: recovered.dataDir })
    try {
      expect((await db.query('SELECT title FROM books')).rows).toEqual([{ title: 'Dune' }])
    } finally {
      await db.close()
    }
  })

  it('protects the configured, running and selected databases and only removes an inactive copy', async () => {
    const store = createDiskBranches(root, undefined)
    const current = await store.create('current', marker)
    const next = await store.create('next', marker)
    await store.select(next.id)
    for (const id of ['default', current.id, next.id]) {
      await expect(store.remove(id, current.id)).rejects.toThrow(/inactive/)
    }
    await expect(store.remove('../../outside', current.id)).rejects.toThrow(/existing/)
    await store.remove(current.id, next.id)
    await expect(lstat(current.dataDir)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(lstat(`${current.dataDir}.json`)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await store.read()).toEqual({ selected: next.id, branches: [next] })
    await rm(join(dirname(next.dataDir), 'active.json'))
    expect((await store.read()).selected).toBeNull()
  })

  it('never treats an arbitrary path, symlink or unrelated directory as a managed copy', async () => {
    const store = createDiskBranches(root, undefined)
    const keep = await store.create('keep', marker)
    const dir = dirname(keep.dataDir)
    const outside = join(root, 'external')
    await marker(outside)
    const id = crypto.randomUUID()
    await symlink(outside, join(dir, id), 'junction')
    await marker(join(dir, 'not-an-id'))
    await mkdir(join(dir, crypto.randomUUID()))
    await writeFile(join(dir, 'active.json'), JSON.stringify('../../external'))
    expect(await store.read()).toEqual({ selected: null, branches: [keep] })
    await store.select('default')
    await expect(store.remove(id, 'default')).rejects.toThrow(/existing/)
    await expect(store.recover(id, 'linked')).rejects.toThrow(/unnamed/)
    expect((await lstat(outside)).isDirectory()).toBe(true)
    expect(() => createDiskBranches(root, keep.dataDir)).toThrow(/overlaps/)
  })
})
