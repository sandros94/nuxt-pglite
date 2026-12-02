import { defineNuxtConfig } from 'nuxt/config'
import PGlite from '../../../src/module'

// Listing `nitropack` in `package.json` is what keeps Nuxt 4 on Nitro 2.
// An app that reaches its database through `DATABASE_URL` only: the socket
// serves PGlite in `nuxt dev`, a test database serves it in the tests.
export default defineNuxtConfig({
  compatibilityDate: 'latest',

  modules: [PGlite],

  pglite: {
    server: {
      enabled: false,
    },
    socket: true,
  },
})
