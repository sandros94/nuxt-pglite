import { defineHandler } from 'nuxt/server'

import { tables, useDB } from '../utils/db'

export default defineHandler(async (_event) => {
  const db = await useDB()

  return db.select().from(tables.test)
})
