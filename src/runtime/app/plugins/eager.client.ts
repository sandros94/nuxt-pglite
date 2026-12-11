import { defineNuxtPlugin } from '#imports'

import { pglite } from '../pglite'

export default defineNuxtPlugin({
  name: 'nuxt-pglite:eager',
  parallel: true,
  env: { islands: false },
  setup() {
    void pglite.use()
  },
})
