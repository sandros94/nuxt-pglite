import { defineNuxtPlugin } from '#imports'

import { pglite } from '../pglite'

export default defineNuxtPlugin({
  name: 'nuxt-pglite:eager',
  parallel: true,
  env: { islands: false },
  setup() {
    const opening = pglite.use()
    if (import.meta.dev)
      void opening.catch((error: unknown) =>
        console.error('[nuxt-pglite] Cannot open database.', error),
      )
  },
})
