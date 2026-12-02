import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'
import type { ConfigOptions } from '@nuxt/test-utils/playwright'

const rootDir = fileURLToPath(new URL('./test/fixtures/client', import.meta.url))

/**
 * Browser tests run against the client fixture, once built and once in
 * `nuxt dev`: the two serve PGlite, its worker and the packages the client
 * config imports through different pipelines.
 */
export default defineConfig<ConfigOptions>({
  testDir: './test/browser',
  forbidOnly: !!process.env.CI,
  projects: [
    { name: 'build', use: { nuxt: { rootDir } } },
    {
      name: 'dev',
      use: {
        nuxt: {
          rootDir,
          dev: true,
          // The dev server runs in a temporary build directory. Its types go
          // next to it: written to the fixture's `.nuxt`, they would point the
          // generated `tsconfig`s at a directory removed after the run.
          nuxtConfig: { typesDir: join(rootDir, '.nuxt/test/types') },
        },
      },
    },
  ],
})
