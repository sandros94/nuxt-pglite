// An extension from the PGlite package and one from a package of its own:
// both load a bundle from a file next to their code.
import { citext } from '@electric-sql/pglite/contrib/citext'
import { vector } from '@electric-sql/pglite-pgvector'

import { definePGliteConfig } from '../../../../src/runtime/core'
import { DIMENSIONS } from '#shared/utils/dimensions'

export default definePGliteConfig({
  extensions: { citext, vector },
  init: async (pg) => {
    await pg.exec(`
      CREATE EXTENSION IF NOT EXISTS citext;
      CREATE EXTENSION IF NOT EXISTS vector;
      CREATE TABLE items (name citext, embedding vector(${DIMENSIONS}));
      INSERT INTO items VALUES ('PGlite', '[1,2,3]');
    `)
  },
})
