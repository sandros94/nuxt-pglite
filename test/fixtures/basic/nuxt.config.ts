import { defineNuxtConfig } from 'nuxt/config'
import PGlite from '../../../src/module'

export default defineNuxtConfig({
  compatibilityDate: 'latest',

  modules: [PGlite],

  pglite: {
    server: {
      options: { dataDir: 'memory://' },
    },
  },
})
