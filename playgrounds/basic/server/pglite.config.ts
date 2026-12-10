import { vector } from '@electric-sql/pglite-pgvector'
/**
 * Not `nuxt-pglite/migrations`: in the monorepo the stub's exports point at
 * `.js` files that exist only as `.ts`, which neither jiti nor rollup resolve.
 * A published install can use the package path.
 */
import { applyMigrations } from '#pglite/migrations'

// Before the migrations, which may use its types.
const createExtensions = (pg: { exec(sql: string): Promise<unknown> }) =>
  pg.exec('CREATE EXTENSION IF NOT EXISTS vector')

export default definePGliteServerConfig({
  extensions: { vector },
  /**
   * No migrations here: a deployed app relies on the platform to apply them,
   * as Netlify Database does at deploy time.
   */
  init: async (pg) => {
    await createExtensions(pg)
  },
  devtoolsActions: [
    {
      id: 'count',
      label: 'Count test rows',
      run: async ({ pg }) => (await pg.query('SELECT count(*)::int AS count FROM test')).rows[0],
    },
  ],
  // Replaces the `init` above instead of adding to it, hence both steps.
  $development: {
    init: async (pg, { runtimeConfig }) => {
      await createExtensions(pg)
      await applyMigrations(pg, runtimeConfig.migrationsDir)
    },
  },
})
