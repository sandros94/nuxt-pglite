// The module's alias rather than `nuxt-pglite/migrations`, because the socket loads this file through jiti. jiti cannot resolve the stub's exports: they point at `.js` files that exist only as `.ts` in the monorepo.
import { applyMigrations } from '#pglite/migrations'

/** The instance the development socket serves in `nuxt dev`. The server side is disabled, so nothing of it reaches the build. */
export default definePGliteServerConfig({
  init: (pg, { runtimeConfig }) => applyMigrations(pg, runtimeConfig.migrationsDir),
  devtoolsActions: [
    {
      id: 'list-migrations',
      label: 'List applied migrations',
      description: 'Shows which SQL files ran on the local database',
      run: async ({ pg }) =>
        (await pg.query('SELECT name, applied_at FROM netlify.migrations ORDER BY name')).rows,
    },
  ],
})
