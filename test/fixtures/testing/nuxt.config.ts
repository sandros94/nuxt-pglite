import { defineNuxtConfig } from 'nuxt/config'
import PGlite from '../../../src/module'

// Listing `nitropack` in `package.json` is what keeps Nuxt 4 on Nitro 2.
export default defineNuxtConfig({
  compatibilityDate: 'latest',

  modules: [PGlite],

  // Not the default: the module and the test helpers must read Nuxt's own `serverDir`.
  serverDir: 'backend',

  runtimeConfig: {
    seed: 'from nuxt.config',
  },

  pglite: {
    server: {
      enabled: false,
    },
    socket: true,
  },
})
