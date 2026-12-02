import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { setup, useTestContext } from '@nuxt/test-utils/e2e'

describe('e2e: module against the client fixture', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('../fixtures/client', import.meta.url)),
    server: false,
  })

  // The main thread talks to the worker and never runs the engine itself, so
  // a second copy of it in the app's chunks is dead weight in every build.
  it('ships the PGlite engine in the worker bundle only', async () => {
    // test-utils builds into a temporary build directory and outputs under it.
    const assets = join(useTestContext().nuxt!.options.buildDir, 'output/public/_nuxt')
    const withEngine: string[] = []
    for (const file of await readdir(assets)) {
      // The engine is the code that locates its WebAssembly file.
      if (
        file.endsWith('.js') &&
        /pglite\.[\w-]+\.wasm/.test(await readFile(join(assets, file), 'utf8'))
      ) {
        withEngine.push(file)
      }
    }
    expect(withEngine).toEqual([expect.stringMatching(/^worker-/)])
  })
})
