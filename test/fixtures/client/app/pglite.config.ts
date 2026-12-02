import { live } from '@electric-sql/pglite/live'
import { vector } from '@electric-sql/pglite-pgvector'
// A CommonJS package, which the browser can only load once Vite has
// pre-bundled it.
import dayjs from 'dayjs'

import { definePGliteClientConfig } from '../../../../src/runtime/client/config'

const due = dayjs('2026-01-01').add(1, 'week').format('YYYY-MM-DD')

export default definePGliteClientConfig({
  // Persistent, so that a reload finds what the page wrote.
  dataDir: 'idb://nuxt-pglite-client-fixture',
  extensions: { vector },
  clientExtensions: { live },
  // Runs in each tab that creates the instance, hence written to run twice.
  init: async (pg) => {
    await pg.exec(`
      CREATE EXTENSION IF NOT EXISTS vector;
      CREATE TABLE IF NOT EXISTS items (id serial PRIMARY KEY, name text NOT NULL);
      INSERT INTO items (name) SELECT 'due ${due}' WHERE NOT EXISTS (SELECT FROM items);
    `)
  },
  devtoolsActions: [
    {
      id: 'count',
      label: 'Count the items',
      run: async ({ pg }) =>
        (await pg.query<{ count: number }>('SELECT count(*)::int AS count FROM items')).rows[0],
    },
  ],
})
