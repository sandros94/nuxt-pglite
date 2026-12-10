import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildNuxt, loadNuxt } from '@nuxt/kit'
import { afterAll, describe, expect, it } from 'vitest'

const rootDir = fileURLToPath(new URL('../fixtures/nitro3', import.meta.url))
const workDirs: string[] = []

describe('e2e: the server config imported by the Vue part of the app', () => {
  afterAll(() => Promise.all(workDirs.map((dir) => rm(dir, { recursive: true, force: true }))))

  it(
    'refuses the config file alone: a file it shares with the app builds',
    { timeout: 240_000 },
    async () => {
      // The fixture's server config imports it too.
      await expect(buildWithPluginImporting('#shared/utils/dimensions')).resolves.toBeUndefined()
      await expect(buildWithPluginImporting('#server/pglite.config')).rejects.toThrow(
        '`server/pglite.config.ts` cannot be imported in the Vue part of your app: it holds the hooks of the server instance. Move what both sides use to a file of its own, and import that file from both.',
      )
    },
  )
})

async function buildWithPluginImporting(specifier: string): Promise<void> {
  const workDir = join(rootDir, '.nuxt/test', randomUUID())
  workDirs.push(workDir)
  const plugin = join(workDir, 'plugin.ts')
  await mkdir(workDir, { recursive: true })
  await writeFile(
    plugin,
    [
      `import { defineNuxtPlugin } from '#app'`,
      `import * as imported from ${JSON.stringify(specifier)}`,
      `export default defineNuxtPlugin(() => ({ provide: { imported: Object.keys(imported) } }))`,
    ].join('\n'),
  )

  const buildDir = join(workDir, 'build')
  const nuxt = await loadNuxt({
    cwd: rootDir,
    overrides: {
      buildDir,
      nitro: { output: { dir: join(buildDir, 'output') } },
      plugins: [plugin],
      // As in an app's own build: Nuxt protects imports outside its tests only.
      test: false,
    },
  })

  try {
    await buildNuxt(nuxt)
  } finally {
    await nuxt.close()
  }
}
