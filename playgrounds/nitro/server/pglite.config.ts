/**
 * Not `nuxt-pglite/core`: the socket module loads this file through jiti, and
 * in the monorepo the stub's exports point at `.js` files that exist only as
 * `.ts`. A published install can use the package path.
 */
import { definePGliteServerConfig } from '../../../src/runtime/core'

export default definePGliteServerConfig({
  init: (pg) =>
    pg.exec(`
      CREATE TABLE IF NOT EXISTS visits (
        id serial PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `),
})
