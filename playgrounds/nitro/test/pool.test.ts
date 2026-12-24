import { PGlite } from '@electric-sql/pglite'
import { useNitroHooks } from 'nitro/app'
import { createPGliteSocketServer } from 'nuxt-pglite/socket'
import { describe, expect, it, vi } from 'vitest'

import { useDB } from '../server/utils/db'

describe('useDB', () => {
  it('reconnects after an idle disconnect and drains the pool on close', async () => {
    const pg = await PGlite.create()
    const socket = await createPGliteSocketServer(pg).listen()
    vi.stubEnv('DATABASE_URL', socket.url)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const pool = useDB().$client
      await pool.query('SELECT 1')
      expect(socket.connections).toBe(1)

      await socket.refuse(new Error('Restarting'))
      await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce())
      await socket.serve(pg)
      expect((await useDB().$client.query('SELECT 2 AS n')).rows).toEqual([{ n: 2 }])

      await useNitroHooks().callHook('close')
      await vi.waitFor(() => expect(socket.connections).toBe(0))
    } finally {
      await socket.close()
      await pg.close()
      vi.unstubAllEnvs()
      warn.mockRestore()
    }
  })
})
