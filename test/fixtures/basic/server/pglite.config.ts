import { citext } from '@electric-sql/pglite/contrib/citext'

import { devGreetings } from './dev-seed'

export default definePGliteServerConfig({
  extensions: { citext },
  init: async (pg, { runtimeConfig }) => {
    await pg.exec(`
      -- basic-fixture-server-marker
      CREATE EXTENSION IF NOT EXISTS citext;
      CREATE TABLE greetings (text text NOT NULL);
    `)
    await pg.query('INSERT INTO greetings VALUES ($1)', [runtimeConfig.greeting])
  },
  devtoolsActions: [{ id: 'server-only', label: 'basic-fixture-action-marker', run: () => {} }],
  $development: {
    devtoolsActions: [
      {
        id: 'seed',
        label: 'basic-fixture-development-marker',
        run: ({ pg }) => pg.query('INSERT INTO greetings VALUES ($1)', devGreetings),
      },
    ],
  },
  $production: {
    dispose: (pg) => pg.exec("SELECT 'basic-fixture-production-marker'"),
  },
})
