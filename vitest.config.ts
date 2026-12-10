import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineVitestProject } from '@nuxt/test-utils/config'
import { defineConfig } from 'vitest/config'

const appFixture = fileURLToPath(new URL('./test/fixtures/app', import.meta.url))

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/unit/**/*.{test,spec}.ts'],
          environment: 'node',
          /**
           * Creating a PGlite instance compiles its wasm, which takes a second or
           * so alone and several while every file starts one at once.
           */
          testTimeout: 20_000,
        },
      },
      /**
       * The fixtures are throwaway Nuxt apps that register the module from
       * `src/`, so the tests run against the sources without a build step.
       */
      {
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.{test,spec}.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'e2e-nitro3',
          include: ['test/e2e-nitro3/**/*.{test,spec}.ts'],
          environment: 'node',
        },
      },
      /**
       * The unit environment of `@nuxt/test-utils`: the tests run inside the
       * app fixture, which this project loads once and does not build.
       */
      await defineVitestProject({
        test: {
          name: 'nuxt',
          include: ['test/nuxt/**/*.{test,spec}.ts'],
          environment: 'nuxt',
          environmentOptions: {
            nuxt: {
              rootDir: appFixture,
              overrides: {
                // Its own, so the fixture's `.nuxt` keeps the types of its `nuxt.config`.
                buildDir: join(appFixture, '.nuxt/test/unit'),
                // The environment has neither `Worker` nor IndexedDB.
                pglite: { app: { worker: false, options: { dataDir: 'memory://' } } },
              },
            },
          },
        },
      }),
    ],
  },
})
