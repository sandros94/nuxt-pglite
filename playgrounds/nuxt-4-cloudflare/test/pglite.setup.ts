import { loadNuxtTestOptions } from 'nuxt-pglite/testing/nuxt'
import { definePGliteGlobalSetup } from 'nuxt-pglite/testing/vitest'

export default definePGliteGlobalSetup(await loadNuxtTestOptions())
