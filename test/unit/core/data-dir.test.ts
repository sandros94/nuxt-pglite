import { describe, expect, it } from 'vitest'

import { toHostDataDir } from '../../../src/runtime/core/data-dir'

describe('toHostDataDir', () => {
  it('reads a plain path and a `file://` one as PGlite does', () => {
    expect(toHostDataDir('.data/pglite')).toBe('.data/pglite')
    expect(toHostDataDir('/var/lib/pglite')).toBe('/var/lib/pglite')
    expect(toHostDataDir('file://.data/pglite')).toBe('.data/pglite')
  })

  it('has no path for an in-memory or browser data directory', () => {
    const dataDirs = [
      undefined,
      '',
      'memory://',
      'memory://app',
      'idb://app',
      'opfs-ahp://app',
      'memfs2opfs://app',
    ]

    expect(dataDirs.map(toHostDataDir)).toEqual(dataDirs.map(() => undefined))
  })
})
