import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { $fetch, setup, startServer, useTestContext } from '@nuxt/test-utils/e2e'

import { createTestDatabase } from '../../src/runtime/testing'
import type { TestDatabase } from '../../src/runtime/testing'
import { loadNuxtTestOptions } from '../../src/runtime/testing/nuxt'
import type { NuxtTestOptions } from '../../src/runtime/testing/nuxt'

describe('e2e: a test database from the Nuxt that `setup()` loads', async () => {
  let options: NuxtTestOptions | undefined
  let db: TestDatabase | undefined
  // Registered first, so it runs after the server is stopped.
  afterAll(async () => {
    await db?.close()
    vi.unstubAllEnvs()
  })

  // Builds the app. The test starts it, once the database has a URL.
  await setup({
    rootDir: fileURLToPath(new URL('../fixtures/testing', import.meta.url)),
    server: false,
  })

  beforeAll(async () => {
    // A variable the test process already holds must not reach the app.
    vi.stubEnv('DATABASE_URL', 'postgres://127.0.0.1:1/another-database')

    options = await loadNuxtTestOptions({ nuxt: useTestContext().nuxt })
    db = await createTestDatabase({ ...options, socket: true, exportEnv: false })
    await startServer({ env: db.env })
  })

  it('returns the runtime config with the keys modules added', () => {
    expect(options?.runtimeConfig).toMatchObject({ seed: 'from nuxt.config', pglite: {} })
  })

  it('reads the rows the test wrote through db.pg', async () => {
    await db!.pg.query("INSERT INTO items (name) VALUES ('written by the test')")
    expect(await $fetch<unknown>('/api/items')).toEqual([{ name: 'written by the test' }])
  })
})
