import { live } from '@electric-sql/pglite/live'
import { vector } from '@electric-sql/pglite-pgvector'
/**
 * A CommonJS package, which the browser can only load once Vite has
 * pre-bundled it.
 */
import dayjs from 'dayjs'

const due = dayjs('2026-01-01').add(1, 'week').format('YYYY-MM-DD')

export default definePGliteAppConfig({
  extensions: { vector },
  mainThreadExtensions: { live },
  // Runs in each tab that creates the instance, hence written to run twice.
  init: async (pg, { runtimeConfig }) => {
    await pg.exec(`
      CREATE EXTENSION IF NOT EXISTS vector;
      CREATE TABLE IF NOT EXISTS items (id serial PRIMARY KEY, name text NOT NULL);
    `)
    await pg.query('INSERT INTO items (name) SELECT $1 WHERE NOT EXISTS (SELECT FROM items)', [
      `${runtimeConfig.public.itemPrefix} ${due}`,
    ])
  },
  // Actions run in `nuxt dev` only, so a build has no use for them.
  $development: {
    devtoolsActions: [
      {
        id: 'count',
        label: 'Count the items',
        run: async ({ pg }) =>
          (await pg.query<{ count: number }>('SELECT count(*)::int AS count FROM items')).rows[0],
      },
    ],
  },
})
