import { expect, test } from '@nuxt/test-utils/playwright'

import { DEVTOOLS_TOKEN } from '../../playwright.config'
import { exerciseDatabases, openDock, presentToken } from './devtools'

test('manages independent databases behind the socket', async ({ page, goto }) => {
  await page.addInitScript(presentToken, DEVTOOLS_TOKEN)
  await goto('/', { waitUntil: 'hydration' })
  await exerciseDatabases(page, await openDock(page))
})

test('confirms reset against the displayed selection and refreshes it after success', async ({
  page,
  goto,
}) => {
  await page.addInitScript(presentToken, DEVTOOLS_TOKEN)
  await goto('/', { waitUntil: 'hydration' })
  const dock = await openDock(page)
  const run = async (sql: string, value: string) => {
    await dock.getByRole('button', { name: 'SQL', exact: true }).click()
    await dock.getByRole('textbox').fill(sql)
    await dock.getByRole('button', { name: 'Run' }).click()
    await expect(dock.getByRole('cell')).toHaveText(value)
  }
  const reset = async (accept: boolean) => {
    await dock.getByRole('button', { name: 'Tools' }).click()
    const action = dock.getByRole('listitem').filter({ hasText: 'reset-database' })
    const confirmation = page.waitForEvent('dialog')
    const click = action.getByRole('button', { name: 'Run' }).click()
    const dialog = await confirmation
    expect(dialog.message()).toContain('default')
    if (accept) await dialog.accept()
    else await dialog.dismiss()
    await click
  }
  await run('CREATE TABLE before_reset(v int); SELECT 1', '1')
  await reset(false)
  await run("SELECT to_regclass('before_reset')::text", 'before_reset')
  await reset(true)
  await expect(dock.getByRole('status')).toContainText('Database reset.')
  await run("SELECT coalesce(to_regclass('before_reset')::text, 'absent')", 'absent')
})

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
