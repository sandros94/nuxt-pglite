import { expect, test } from '@nuxt/test-utils/playwright'

import type { PGliteDevtoolsBridge } from '../../src/runtime/client/plugins/devtools.client'

/** The element a Nuxt app is mounted on, as seen from the page. */
interface AppRoot extends Element {
  __vue_app__: { config: { globalProperties: { $nuxt: Record<symbol, PGliteDevtoolsBridge> } } }
}

/**
 * Each test gets a browser context of its own, and with it an empty IndexedDB:
 * the database starts from what the client config's `init` creates.
 */
test('creates the instance from the client config', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })

  // Written by `init`, with a value the config computes from a CommonJS package.
  await expect(page.getByTestId('items').getByRole('listitem')).toHaveText(['due 2026-01-08'])
})

test('loads an extension package in the worker', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })

  await expect(page.getByTestId('distance')).toHaveText('2')
})

test('updates a live query when the data changes', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  const items = page.getByTestId('items').getByRole('listitem')
  await expect(items).toHaveCount(1)

  await page.getByTestId('add').click()

  await expect(items).toHaveText(['due 2026-01-08', 'added 1'])
})

test('keeps the data across a reload', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  const items = page.getByTestId('items').getByRole('listitem')
  await expect(items).toHaveCount(1)
  await page.getByTestId('add').click()
  await expect(items).toHaveCount(2)

  await page.reload()

  await expect(items).toHaveText(['due 2026-01-08', 'added 1'])
})

test('shares the instance between tabs', async ({ page, goto, context }) => {
  await goto('/', { waitUntil: 'hydration' })
  const other = await context.newPage()
  await other.goto(page.url())
  const items = other.getByTestId('items').getByRole('listitem')
  await expect(items).toHaveCount(1)

  await page.getByTestId('add').click()

  await expect(items).toHaveText(['due 2026-01-08', 'added 1'])
})

test('runs a client action for the DevTools tab', async ({ page, goto }, { project }) => {
  test.skip(project.name !== 'dev', 'DevTools is development tooling')
  await goto('/', { waitUntil: 'hydration' })
  await expect(page.getByTestId('items').getByRole('listitem')).toHaveCount(1)

  // The tab runs in an iframe and reaches the app the same way: through its
  // `NuxtApp`, under a key from the registry same-origin frames share.
  const outcome = await page.evaluate(() => {
    const root = document.querySelector<AppRoot>('#__nuxt')!
    // oxlint-disable-next-line no-underscore-dangle -- where Vue keeps the app of a mounted element
    const nuxtApp = root.__vue_app__.config.globalProperties.$nuxt
    return nuxtApp[Symbol.for('nuxt-pglite:devtools')]!.run('count')
  })

  expect(outcome).toEqual({ ok: true, result: { count: 1 } })
})
