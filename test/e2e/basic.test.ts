import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getNitroVersion } from '@nuxt/kit'
import { describe, expect, it } from 'vitest'
import { $fetch, setup, useTestContext } from '@nuxt/test-utils/e2e'

// One `setup()` per file: each call builds and boots the fixture again.
describe('e2e: module against the basic fixture', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('../fixtures/basic', import.meta.url)),
    env: { NUXT_GREETING: 'from the environment' },
  })

  it('builds with Nitro 2', () => {
    expect(getNitroVersion(useTestContext().nuxt)).toBe(2)
  })

  it('renders the index page', async () => {
    const html = await $fetch<string>('/')
    expect(html).toContain('<div>basic</div>')
  })

  it('queries the server PGlite instance with a configured extension', async () => {
    /**
     * Typed explicitly, because the route is the fixture's and unknown here.
     * Resolving it through Nitro 3's route types can exceed TypeScript's depth
     * limit, depending on unrelated declarations in the program.
     */
    expect(await $fetch<unknown>('/api/query')).toMatchObject({ sum: 2, ci: true })
  })

  it('hands `init` the runtime config as the server resolves it', async () => {
    expect(await $fetch<unknown>('/api/query')).toMatchObject({ greeting: 'from the environment' })
  })

  it("builds the server from its own config file, with the build's override alone", async () => {
    const output = join(useTestContext().nuxt!.options.buildDir, 'output')

    const server = await readTree(join(output, 'server'))

    expect(server).toContain('basic-fixture-server-marker')
    expect(server).toContain('basic-fixture-production-marker')
    expect(server).not.toContain('basic-fixture-development-marker')
    // An action runs from `nuxt dev` alone.
    expect(server).not.toContain('basic-fixture-action-marker')
    // The module that only the development override imports.
    expect(server).not.toContain('basic-fixture-dev-module')
    expect(server).not.toContain('basic-fixture-app-marker')
    expect(await readTree(join(output, 'public'))).not.toMatch(
      /basic-fixture-[\w-]+-(?:marker|module)/,
    )
  })

  it('ships no PGlite in the client bundle while `pglite.app` is disabled', async () => {
    // test-utils builds into a temporary build directory and outputs under it.
    const assets = join(useTestContext().nuxt!.options.buildDir, 'output/public/_nuxt')
    const scripts = (await readdir(assets)).filter((file) => file.endsWith('.js'))
    expect(scripts.length).toBeGreaterThan(0)
    for (const file of scripts) {
      expect(await readFile(`${assets}/${file}`, 'utf8')).not.toMatch(/PGliteWorker|electric-sql/)
    }
  })
})

async function readTree(directory: string): Promise<string> {
  const files = await readdir(directory, { recursive: true })
  const scripts = files.filter((file) => /\.m?js$/.test(file) && !file.includes('node_modules'))
  return (await Promise.all(scripts.map((file) => readFile(join(directory, file), 'utf8')))).join(
    '\n',
  )
}
