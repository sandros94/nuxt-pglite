import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

import { pglite, usePGlite } from '../../src/runtime/app'
import type { PGliteAppInstance } from '../../src/runtime/app'
import ItemList from '../fixtures/app/app/components/ItemList.client.vue'

// The `nuxt` project in `vitest.config.ts` loads the app fixture with `pglite.app.worker` off.
describe('unit environment: the in-browser instance in the main thread', () => {
  // The next `usePGlite()` creates an empty database and runs `init` again.
  afterEach(() => pglite.close())

  it('creates the instance from both parts of the app config, in the tab', async () => {
    const pg = await usePGlite()

    expectTypeOf(pg).toEqualTypeOf<PGliteAppInstance>()
    // `init` ran, and `vector`, from the worker's part of the config, is loaded.
    const { rows } = await pg.query(
      `SELECT name, '[1,2,3]'::vector <-> '[1,2,5]'::vector AS distance FROM items`,
    )

    expect(rows).toEqual([{ name: 'due 2026-01-08', distance: 2 }])
    expect('isLeader' in pg).toBe(false)

    await pg.query(`INSERT INTO items (name) VALUES ('left by this test')`)
  })

  it('feeds a component that reads through a live query', { timeout: 30_000 }, async () => {
    const wrapper = await mountSuspended(ItemList)

    // The component's first query starts the database.
    await vi.waitFor(
      () => {
        expect(wrapper.find('[data-testid="items"]').text()).toBe('due 2026-01-08')
        expect(wrapper.find('[data-testid="distance"]').text()).toBe('2')
      },
      { timeout: 20_000 },
    )
  })
})
