import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { resolvePgDump } from '../../src/pg-dump'

describe('resolvePgDump', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nuxt-pglite-tools-'))
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('resolves the app’s pg_dump without loading it or interpreting its peers', async () => {
    const dir = join(root, 'node_modules', '@electric-sql/pglite-tools')
    await mkdir(dir, { recursive: true })
    const manifest = { name: '@electric-sql/pglite-tools', exports: { './pg_dump': './entry.js' } }
    await writeFile(join(dir, 'package.json'), JSON.stringify(manifest))
    const entry = join(dir, 'entry.js')
    await writeFile(entry, `throw new Error('must not load')`)
    expect(await resolvePgDump(root)).toEqual({ entry })
  })

  it('names the optional package when it is missing from the app', async () => {
    expect(await resolvePgDump(root)).toEqual({
      error: expect.stringContaining('@electric-sql/pglite-tools'),
    })
  })
})
