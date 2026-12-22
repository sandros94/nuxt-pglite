import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'
import type { ConfigOptions } from '@nuxt/test-utils/playwright'

const rootDir = fileURLToPath(new URL('./test/fixtures/app', import.meta.url))

export const DEVTOOLS_TOKEN = 'nuxt-pglite-browser-tests'

/**
 * Browser tests run against the app fixture, once built and once in `nuxt dev`: the two serve PGlite, its worker and the packages the config file imports through different pipelines. A third build runs the instance in the tab, without the worker. The DevTools dock runs against the fixtures with a server instance, one per Nitro major, and once with that instance behind the development socket.
 *
 * A project builds or starts its Nuxt once per worker, so each keeps to one test file: Playwright may hand a second file to a second worker.
 */
export default defineConfig<ConfigOptions>({
  testDir: './test/browser',
  forbidOnly: !!process.env.CI,
  // On a runner's few cores, a second worker builds its app while the first one's tests wait.
  workers: process.env.CI ? 1 : undefined,
  projects: [
    { name: 'build', testMatch: 'app.test.ts', use: { nuxt: { rootDir } } },
    {
      name: 'main-thread',
      testMatch: 'app.test.ts',
      use: { nuxt: { rootDir, nuxtConfig: { pglite: { app: { worker: false } } } } },
    },
    {
      name: 'dev',
      testMatch: 'app.test.ts',
      use: {
        nuxt: {
          rootDir,
          dev: true,
          // The dev server runs in a temporary build directory. Its types go next to it: written to the fixture's `.nuxt`, they would point the generated `tsconfig`s at a directory removed after the run.
          nuxtConfig: { typesDir: join(rootDir, '.nuxt/test/types') },
        },
      },
    },
    // Dev servers started together race for the ports of Vite and of DevTools, and the loser's dock fails. Each project with one therefore runs after the one before it.
    devtools('devtools', 'devtools.test.ts', './test/fixtures/basic', { after: 'dev' }),
    devtools('devtools-nitro3', 'devtools.test.ts', './test/fixtures/nitro3', {
      after: 'devtools',
    }),
    devtools('devtools-socket', 'devtools-socket.test.ts', './test/fixtures/basic', {
      after: 'devtools-nitro3',
      nuxtConfig: { pglite: { socket: true } },
    }),
    devtools('devtools-app', 'devtools-app.test.ts', './test/fixtures/app', {
      after: 'devtools-socket',
    }),
    devtools('devtools-main', 'devtools-app.test.ts', './test/fixtures/app', {
      after: 'devtools-app',
      nuxtConfig: { pglite: { app: { worker: false } } },
    }),
    devtools('devtools-memory', 'devtools-memory.test.ts', './test/fixtures/app', {
      after: 'devtools-main',
      nuxtConfig: { pglite: { app: { worker: false, options: { dataDir: 'memory://' } } } },
    }),
  ],
})

/** The DevTools dock against a fixture with a server instance, in `nuxt dev`. */
function devtools(
  name: string,
  testMatch: string,
  fixture: string,
  { after, nuxtConfig = {} }: { after: string; nuxtConfig?: object },
) {
  const fixtureDir = fileURLToPath(new URL(fixture, import.meta.url))

  return {
    name,
    testMatch,
    dependencies: [after],
    use: {
      nuxt: {
        rootDir: fixtureDir,
        dev: true,
        nuxtConfig: {
          ...nuxtConfig,
          typesDir: join(fixtureDir, '.nuxt/test/types'),
          vite: { devtools: { clientAuthTokens: [DEVTOOLS_TOKEN] } },
        },
      },
    },
  }
}
