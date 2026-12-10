/**
 * No import of `definePGliteServerConfig`, as in an app: `loadPGliteConfig`
 * must handle that.
 */
export default definePGliteServerConfig({
  init: async (pg) => {
    await pg.exec('CREATE TABLE IF NOT EXISTS items (id serial PRIMARY KEY, name text NOT NULL)')
  },
})
