import { expect, test } from '@nuxt/test-utils/playwright'

import { DEVTOOLS_TOKEN } from '../../playwright.config'
import { openDock, presentToken } from './devtools'

test('runs a socket action with the terminals of DevTools, next to the socket', async ({
  page,
  goto,
}) => {
  await page.addInitScript(presentToken, DEVTOOLS_TOKEN)
  await goto('/', { waitUntil: 'hydration' })
  const dock = await openDock(page)

  await dock.getByRole('button', { name: 'Tools' }).click()
  const action = dock.getByRole('listitem').filter({ hasText: 'basic-fixture-socket-marker' })
  await action.getByRole('button', { name: 'Run' }).click()
  await expect(action.locator('pre:not(.error)')).toContainText('child reached postgres://')

  // A second run starts the same command again.
  await action.getByRole('button', { name: 'Run' }).click()
  await expect(action.locator('pre:not(.error)')).toContainText('child reached postgres://')

  await dock.getByRole('button', { name: 'SQL' }).click()
  await dock.getByRole('textbox').fill('SELECT text FROM greetings')
  await dock.getByRole('button', { name: 'Run' }).click()
  await expect(dock.getByRole('cell')).toHaveText(['from nuxt.config'])
})
