import { defineNuxtConfig } from 'nuxt/config'
import PGlite from '../../../src/module'

// Listing `nitropack` in `package.json` is what keeps Nuxt 4 on Nitro 2.
export default defineNuxtConfig({
  compatibilityDate: 'latest',

  modules: [PGlite],

  runtimeConfig: {
    public: { itemPrefix: 'due' },
  },

  pglite: {
    server: {
      enabled: false,
    },
    app: {
      enabled: true,
      // Persistent, so that a reload finds what the page wrote.
      options: { dataDir: 'idb://nuxt-pglite-app-fixture' },
    },
  },
})
