import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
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

  // The app's config reaches the server output too, since the server renders the app.
  it("builds each side from its own config file, with the build's override alone", async () => {
    const output = join(useTestContext().nuxt!.options.buildDir, 'output')

    const server = await readTree(join(output, 'server'))
    const browser = await readTree(join(output, 'public'))

    expect(server).toContain('nitro3-fixture-server-marker')
    expect(server).not.toContain('nitro3-fixture-development-marker')
    expect(browser).toContain('nitro3-fixture-app-marker')
    expect(browser).not.toContain('nitro3-fixture-server-marker')
    // An action runs from `nuxt dev` alone.
    expect(server + browser).not.toMatch(/nitro3-fixture-\w+-action-marker/)
  })

  /**
   * Tracing copies a package whole, which for a workspace package is the
   * repository it resolves to.
   */
  it('leaves dependency tracing to the app', () => {
    expect(useTestContext().nuxt!.options.nitro.traceDeps).toBeUndefined()
  })

  /**
   * Vite serves a package kept out of the optimizer as is, which breaks a
   * CommonJS one.
   */
  it('keeps PGlite alone out of the dependency optimizer', () => {
    const exclude = useTestContext().nuxt!.options.vite.optimizeDeps?.exclude
    expect(exclude).toContain('@electric-sql/pglite')
    expect(exclude).not.toContain('@electric-sql/pglite-pgvector')
  })

  // Vite pre-bundles before the first page loads only what the files it scans import.
  it('has Vite scan the app config for the packages it imports', () => {
    const { srcDir, vite } = useTestContext().nuxt!.options

    expect(vite.optimizeDeps?.entries).toContain(join(srcDir, 'pglite.config.ts'))
  })
})

async function readTree(directory: string): Promise<string> {
  const files = await readdir(directory, { recursive: true })
  const scripts = files.filter((file) => /\.m?js$/.test(file) && !file.includes('node_modules'))
  return (await Promise.all(scripts.map((file) => readFile(join(directory, file), 'utf8')))).join(
    '\n',
  )
}
