import { fileURLToPath } from 'node:url'
import { loadNuxt, useRuntimeConfig } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { ModuleSocketOptions } from '../../src/types'

const cwd = fileURLToPath(new URL('../fixtures/testing', import.meta.url))

describe('Nuxt socket database URLs', () => {
  afterEach(() => vi.unstubAllEnvs())

  describe.each([
    { name: 'declared databaseUrl', socket: true, runtimeConfig: { databaseUrl: '' } },
    { name: 'explicit env', socket: { env: 'NUXT_DATABASE_URL' }, runtimeConfig: {} },
  ] as const)('$name', ({ socket, runtimeConfig }) => {
    let nuxt: Nuxt

    beforeAll(async () => {
      vi.stubEnv('DATABASE_URL', undefined)
      vi.stubEnv('NUXT_DATABASE_URL', '')
      nuxt = await loadNuxt({
        cwd,
        dev: true,
        overrides: {
          devtools: { enabled: false },
          runtimeConfig,
          pglite: { server: { enabled: false, options: { dataDir: 'memory://' } }, socket },
        },
      })
    })

    it('exposes the socket URL privately and restores the original environment on close', async () => {
      try {
        const url = nuxt.options.runtimeConfig.pglite.url
        expect(url).toBeTruthy()
        expect(process.env.DATABASE_URL).toBe(socket === true ? url : undefined)
        expect(process.env.NUXT_DATABASE_URL).toBe(url)
        const config = nuxt.runWithContext(useRuntimeConfig)
        expect(config.databaseUrl).toBe(url)
        expect(config.public).not.toHaveProperty('databaseUrl')
      } finally {
        await nuxt.close()
      }
      expect(process.env.DATABASE_URL).toBeUndefined()
      expect(process.env.NUXT_DATABASE_URL).toBe('')
    })
  })

  it.each<ModuleSocketOptions>([
    { env: 'NUXT_DATABASE_URL' },
    { env: { NUXT_DATABASE_URL: (url) => url } },
  ])('registers a private build default without baking in a URL for $env', async (socket) => {
    const external = 'postgres://external.invalid/app'
    vi.stubEnv('NUXT_DATABASE_URL', external)
    const nuxt = await loadNuxt({ cwd, dev: false, overrides: { pglite: { socket } } })
    try {
      expect(nuxt.options.runtimeConfig.databaseUrl).toBe('')
      expect(nuxt.options.runtimeConfig.pglite.url).toBe('')
      expect(nuxt.runWithContext(useRuntimeConfig).databaseUrl).toBe(external)
    } finally {
      await nuxt.close()
    }
  })
})
