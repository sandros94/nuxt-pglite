import { citext } from '@electric-sql/pglite/contrib/citext'

import { definePGliteConfig } from '../../../../src/runtime/core'

export default definePGliteConfig({
  extensions: { citext },
  init: async (pg) => {
    await pg.exec('CREATE EXTENSION IF NOT EXISTS citext')
  },
})
