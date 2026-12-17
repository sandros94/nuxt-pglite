import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetInstance } from '../../src/instance'
import { createHookContext } from '../../src/runtime/core/config'
import { createInstance } from '../../src/runtime/core/instance'
import type { PGliteClass } from '../../src/runtime/core/instance'

const context = createHookContext()

describe('createInstance and resetInstance', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nuxt-pglite-reset-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('recreates the instance from an empty data directory, running init again', async () => {
    const init = vi.fn<(pg: PGlite, context: unknown) => Promise<void>>(async (pg) => {
      await pg.exec('CREATE TABLE IF NOT EXISTS seeded (id int)')
    })
    const config = { dataDir: join(directory, 'db'), init }
    const db = await createInstance(PGlite, config, context)
    await db.exec('CREATE TABLE extra (id int)')

    const next = await resetInstance(PGlite, config, context, () => db.close())
    try {
      expect(db.closed).toBe(true)
      expect(init).toHaveBeenCalledTimes(2)
      expect(init.mock.calls.map(([, received]) => received)).toEqual([context, context])
      const { rows } = await next.query<{ name: string }>(
        "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
      )
      expect(rows).toEqual([{ name: 'seeded' }])
    } finally {
      await next.close()
    }
  }, 30_000)

  it('refuses a browser filesystem before releasing anything', async () => {
    const release = vi.fn<() => Promise<void>>(async () => {})
    for (const dataDir of ['idb://app', 'opfs-ahp://app', 'memfs2opfs://app']) {
      await expect(resetInstance(PGlite, { dataDir }, context, release)).rejects.toThrow(
        /not stored on disk/,
      )
    }
    expect(release).not.toHaveBeenCalled()
  })

  it('recreates an in-memory database, which has no directory to delete', async () => {
    const release = vi.fn<() => Promise<void>>(async () => {})
    const created = { closed: false }
    const create = vi.fn<() => Promise<typeof created>>(async () => created)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `create` is all that is called, and its instance is handed back untouched
    const InMemory = { create } as object as PGliteClass

    for (const dataDir of [undefined, 'memory://']) {
      expect(await resetInstance(InMemory, { dataDir }, context, release)).toBe(created)
    }

    expect(create.mock.calls).toEqual([[{ dataDir: undefined }], [{ dataDir: 'memory://' }]])
    expect(release).toHaveBeenCalledTimes(2)
  })

  it('refuses a directory that does not look like PGlite', async () => {
    const dataDir = join(directory, 'project')
    await mkdir(dataDir)
    await writeFile(join(dataDir, 'package.json'), '{}')
    const release = vi.fn<() => Promise<void>>(async () => {})

    await expect(resetInstance(PGlite, { dataDir }, context, release)).rejects.toThrow(
      /does not look like a PGlite data directory/,
    )
    expect(release).not.toHaveBeenCalled()
  })
})
