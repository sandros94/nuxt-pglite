import { live } from '@electric-sql/pglite/live'

import { PINS_SQL, PLANETS_SQL, TODOS_SQL } from './utils/examples'

const setup = PINS_SQL + TODOS_SQL + PLANETS_SQL

export default definePGliteAppConfig({
  mainThreadExtensions: { live },
  init: async (pg) => {
    await pg.exec(setup)
  },
  devtoolsActions: [
    {
      id: 'reset',
      label: 'Reset the examples',
      description: 'Drops and seeds the tables the interactive examples use',
      run: async ({ pg }) => {
        await pg.transaction(async (tx) => {
          await tx.exec('DROP TABLE IF EXISTS pinned_destinations, todos, planets')
          await tx.exec(setup)
        })
        return 'Tables recreated'
      },
    },
  ],
})
