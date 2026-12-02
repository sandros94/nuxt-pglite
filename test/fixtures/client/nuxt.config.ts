import { defineNuxtConfig } from 'nuxt/config'
import PGlite from '../../../src/module'

// Listing `nitropack` in `package.json` is what keeps Nuxt 4 on Nitro 2.
export default defineNuxtConfig({
  compatibilityDate: 'latest',

  modules: [PGlite],

  pglite: {
    server: {
      enabled: false,
    },
    client: {
      enabled: true,
    },
  },
})
