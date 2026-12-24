import { loadNuxtTestOptions } from 'nuxt-pglite/testing/nuxt'
import { definePGliteGlobalSetup } from 'nuxt-pglite/testing/vitest'

export default definePGliteGlobalSetup({
  ...(await loadNuxtTestOptions()),
  // Two parallel queries and the test's own client. A leaked client per request exhausts the socket.
  socket: { maxConnections: 3 },
})
