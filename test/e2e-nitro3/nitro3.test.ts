import { fileURLToPath } from 'node:url'
import { getNitroVersion } from '@nuxt/kit'
import { describe, expect, it } from 'vitest'
import { $fetch, setup, useTestContext } from '@nuxt/test-utils/e2e'

describe('e2e: module against the Nitro 3 fixture', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('../fixtures/nitro3', import.meta.url)),
  })

  it('builds with Nitro 3', () => {
    expect(getNitroVersion(useTestContext().nuxt)).toBe(3)
  })

  it('loads extensions from the bundled server, where their files are emitted', async () => {
    expect(await $fetch<unknown>('/api/query')).toEqual({ embedding: '[1,2,3]' })
  })

  // What the config files import is the app's code, which the module does not
  // configure the build for. A traced package is copied whole, which for a
  // workspace package is the repository it resolves to.
  it('leaves dependency tracing to the app', () => {
    expect(useTestContext().nuxt!.options.nitro.traceDeps).toBeUndefined()
  })

  // A package kept out of the optimizer is served as is, which breaks a
  // CommonJS one.
  it('keeps PGlite alone out of the dependency optimizer', () => {
    const exclude = useTestContext().nuxt!.options.vite.optimizeDeps?.exclude
    expect(exclude).toContain('@electric-sql/pglite')
    expect(exclude).not.toContain('@electric-sql/pglite-pgvector')
  })
})
