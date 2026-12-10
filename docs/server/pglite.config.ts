/**
 * The module's alias rather than `nuxt-pglite/migrations`, because the socket
 * loads this file through jiti. jiti cannot resolve the stub's exports: they
 * point at `.js` files that exist only as `.ts` in the monorepo.
 */
import { applyMigrations } from '#pglite/migrations'

/**
 * The instance the development socket serves in `nuxt dev`. The server side
 * is disabled, so nothing of it reaches the build.
 */
export default definePGliteServerConfig({
  init: (pg, { runtimeConfig }) => applyMigrations(pg, runtimeConfig.migrationsDir),
  devtoolsActions: [
    {
      id: 'seed-visits',
      label: 'Seed visits',
      description: 'Inserts three rows into the `visits` table, spread over the last hour',
      run: async ({ pg }) =>
        (
          await pg.query(`
            INSERT INTO visits (created_at)
            VALUES (now() - interval '1 hour'), (now() - interval '30 minutes'), (now())
          `)
        ).affectedRows,
    },
    {
      id: 'clear-visits',
      label: 'Clear visits',
      description: 'Deletes every row of the `visits` table',
      run: async ({ pg }) => (await pg.query('DELETE FROM visits')).affectedRows,
    },
  ],
})
