import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/unit/**/*.{test,spec}.ts'],
          environment: 'node',
          // Creating a PGlite instance compiles its wasm: a second or so alone,
          // several while every file starts one at once.
          testTimeout: 20_000,
        },
      },
      // The fixtures are throwaway Nuxt apps that register the module straight
      // from `src/`: no build step, the tests run against the sources.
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
    ],
  },
})
