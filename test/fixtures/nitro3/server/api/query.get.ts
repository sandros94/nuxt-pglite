import { defineEventHandler } from 'nuxt/server'

import { usePGlite } from '#pglite/server'

export default defineEventHandler(async () => {
  const pg = await usePGlite()
  const { rows } = await pg.query<{ embedding: string }>(
    `SELECT embedding::text FROM items WHERE name = 'pglite';`,
  )
  return rows[0]
})
