import { live } from '@electric-sql/pglite/live'
import { vector } from '@electric-sql/pglite-pgvector'

export default definePGliteAppConfig({
  extensions: { vector },
  mainThreadExtensions: { live },
  init: async (pg) => {
    await pg.exec('CREATE EXTENSION IF NOT EXISTS vector')
  },
  devtoolsActions: [
    {
      id: 'clear',
      label: 'Clear the test table',
      run: async ({ pg }) => (await pg.query('DELETE FROM test')).affectedRows,
    },
  ],
})
