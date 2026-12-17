import { defineNuxtConfig } from 'nuxt/config'
import PGlite from '../../../src/module'

export default defineNuxtConfig({
  compatibilityDate: 'latest',

  modules: [PGlite],

  runtimeConfig: {
    greeting: 'from nuxt.config',
  },

  pglite: {
    server: {
      options: { dataDir: 'memory://' },
    },
  },
})
