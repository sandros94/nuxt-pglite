/**
 * An extension from the PGlite package and one from a package of its own.
 * Both load a bundle from a file next to their code.
 */
import { citext } from '@electric-sql/pglite/contrib/citext'
import { vector } from '@electric-sql/pglite-pgvector'

import { DIMENSIONS } from '#shared/utils/dimensions'

export default definePGliteServerConfig({
  extensions: { citext, vector },
  init: async (pg) => {
    await pg.exec(`
      -- nitro3-fixture-server-marker
      CREATE EXTENSION IF NOT EXISTS citext;
      CREATE EXTENSION IF NOT EXISTS vector;
      CREATE TABLE items (name citext, embedding vector(${DIMENSIONS}));
      INSERT INTO items VALUES ('PGlite', '[1,2,3]');
    `)
  },
  devtoolsActions: [
    { id: 'server-only', label: 'nitro3-fixture-server-action-marker', run: () => {} },
  ],
  $development: {
    devtoolsActions: [
      { id: 'dev-only', label: 'nitro3-fixture-development-marker', run: () => {} },
    ],
  },
})
