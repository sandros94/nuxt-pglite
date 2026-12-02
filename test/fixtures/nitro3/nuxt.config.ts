import { defineNuxtConfig } from 'nuxt/config'
import PGlite from '../../../src/module'

// Listing `nitro` in `package.json` is what makes Nuxt 4 build with Nitro 3.
export default defineNuxtConfig({
  compatibilityDate: 'latest',

  modules: [PGlite],

  pglite: {
    server: {
      options: { dataDir: 'memory://' },
    },
    client: {
      enabled: true,
    },
  },
})
