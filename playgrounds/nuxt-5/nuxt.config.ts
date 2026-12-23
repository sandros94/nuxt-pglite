export default defineNuxtConfig({
  compatibilityDate: 'latest',

  modules: ['nuxt-pglite'],

  pglite: {
    // PGlite in `nuxt dev` only: production reaches Postgres through Hyperdrive.
    server: { enabled: false },
    socket: { port: 5458 },
  },

  nitro: {
    preset: 'cloudflare_module',
    // The preset's dev server runs in miniflare, which has no local Hyperdrive. On Node the app reaches the socket through `DATABASE_URL`.
    devServer: { runner: 'node-worker' },
  },

  typescript: {
    // The stub includes both server plugins. The Nitro 2 fixture checks its own plugin.
    serverTsConfig: { exclude: ['../../../dist/runtime/server/plugins/nitro2'] },
    // Nuxt 5 checks `nuxt.config.ts` under `nodenext`, and the stubbed module's declarations re-export sources with extensionless relative imports. Remove once the playground uses a built module.
    nodeTsConfig: {
      compilerOptions: { module: 'preserve', moduleResolution: 'bundler' },
      // The suite runs in Node, next to the config, outside the app and server projects.
      include: ['../vitest.config.ts', '../test/**/*'],
    },
  },
})
