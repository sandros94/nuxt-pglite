import { fileURLToPath } from 'node:url'
import { getNitroVersion, loadNuxt, useNitro } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import { Client } from 'pg'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

describe('development socket shutdown', () => {
  afterEach(() => vi.unstubAllEnvs())

  describe.each([
    { fixture: 'testing', version: 2 },
    { fixture: 'nitro3', version: 3 },
  ])('Nitro $version', ({ fixture, version }) => {
    let nuxt: Nuxt

    beforeAll(async () => {
      nuxt = await loadFixture(fixture)
      await nuxt.ready()
    })

    it('lets Nitro finish using the socket before disconnecting clients', async () => {
      const url = process.env.PGLITE_TEST_URL
      const errors: Error[] = []
      let rows: unknown

      try {
        expect(getNitroVersion(nuxt)).toBe(version)
        expect.assert(url)
        const client = new Client({ connectionString: url })
        client.on('error', (error) => errors.push(error))
        await client.connect()

        const nitro = nuxt.runWithContext(useNitro)
        nitro.hooks.hook('close', async () => {
          try {
            rows = (await client.query('SELECT 1 AS n')).rows
            expect(process.env.PGLITE_TEST_URL).toBe(url)
          } finally {
            await client.end()
          }
        })
      } finally {
        await nuxt.close()
      }

      expect(rows).toEqual([{ n: 1 }])
      expect(errors).toEqual([])
      await expectClosed(url)
    })
  })

  it('releases the socket without masking a Nitro shutdown failure', async () => {
    const nuxt = await loadFixture('testing')
    const failure = new Error('Nitro shutdown failed')
    await nuxt.ready()
    const url = process.env.PGLITE_TEST_URL
    expect.assert(url)

    const nitro = nuxt.runWithContext(useNitro)
    nitro.hooks.hook('close', () => {
      throw failure
    })

    await expect(nuxt.close()).rejects.toBe(failure)
    await expectClosed(url)
  })

  it('releases the socket when startup fails before ready', async () => {
    const nuxt = await loadFixture('testing')
    const failure = new Error('Failed after module setup')
    let url: string | undefined

    nuxt.hook('modules:done', () => {
      throw failure
    })

    try {
      await expect(nuxt.ready()).rejects.toBe(failure)
      url = process.env.PGLITE_TEST_URL
      expect.assert(url)
    } finally {
      await nuxt.close()
    }

    await expectClosed(url)
  })
})

function loadFixture(fixture: string) {
  vi.stubEnv('PGLITE_TEST_URL', undefined)

  return loadNuxt({
    cwd: fileURLToPath(new URL(`../fixtures/${fixture}`, import.meta.url)),
    dev: true,
    ready: false,
    overrides: {
      devtools: { enabled: false },
      pglite: {
        server: { enabled: false, options: { dataDir: 'memory://' } },
        socket: { port: 0, env: 'PGLITE_TEST_URL' },
      },
    },
  })
}

async function expectClosed(url: string) {
  expect(process.env.PGLITE_TEST_URL).toBeUndefined()
  const client = new Client({ connectionString: url })
  try {
    await expect(client.connect()).rejects.toMatchObject({ code: 'ECONNREFUSED' })
  } finally {
    await client.end()
  }
}
