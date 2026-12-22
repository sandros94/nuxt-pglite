import { definePlugin } from 'nitro'

import { eager } from '#pglite/server-config'
import { pglite } from '../../utils/pglite'

export default definePlugin((nitro) => {
  if (eager) {
    const opening = pglite.use()
    if (import.meta.dev)
      void opening.catch((error: unknown) =>
        console.error('[nuxt-pglite] Cannot open database.', error),
      )
  }
  nitro.hooks.hook('close', () => pglite.close())
})
