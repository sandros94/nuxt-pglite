import { readFile } from 'node:fs/promises'
import { expect, test } from '@nuxt/test-utils/playwright'
import type { Page } from '@playwright/test'

declare global {
  interface Window {
    __DEVFRAME_HUB_CLIENT_CONTEXT__?: {
      docks: { entries: { id: string }[]; switchEntry: (id: string) => Promise<unknown> }
      rpc: { call: (name: string, ...args: unknown[]) => Promise<unknown> }
    }
  }
}

/** Stores a token DevTools trusts where its client reads the one it connects with. */
export function presentToken(token: string) {
  localStorage.setItem('__DEVFRAME_CONNECTION_AUTH_TOKEN__', token)
}

/** Opens the PGlite dock from the app's page, as its entry in the DevTools panel does. */
export async function openDock(page: Page) {
  const frame = page.locator('iframe[src$="/__nuxt-pglite"]')
  const select = () =>
    page.evaluate(async () => {
      // oxlint-disable-next-line no-underscore-dangle -- where DevTools keeps the docks of the app's page
      const docks = window.__DEVFRAME_HUB_CLIENT_CONTEXT__?.docks
      if (!docks?.entries.some((entry) => entry.id === 'nuxt-pglite')) {
        throw new Error('DevTools does not list the PGlite dock yet.')
      }
      await docks.switchEntry('nuxt-pglite')
    })

  // The DevTools panel selects its own page once it has loaded it, over a dock of its group selected before. That page loads with the panel, which the first selection opens.
  await expect(select).toPass()
  await expect
    .poll(() => page.frames().some((child) => child.url().includes('/__nuxt_devtools__/client/#/')))
    .toBe(true)

  // Vite reloads the app while the dev server still writes its types, which starts that over.
  await expect(async () => {
    await select()
    await expect(frame).toHaveCSS('opacity', '1', { timeout: 500 })
    await page.waitForTimeout(250)
    await expect(frame).toHaveCSS('opacity', '1', { timeout: 1 })
  }).toPass()

  return frame.contentFrame()
}

/** Each server fixture creates its own tables on init. The imported table is independent of them. */
export async function exerciseDatabases(page: Page, dock: ReturnType<Page['frameLocator']>) {
  test.setTimeout(60_000)
  const name = `review/${crypto.randomUUID()}`
  const card = dock.getByRole('region', { name: 'Server databases' })
  await dock.getByRole('button', { name: 'Databases', exact: true }).click()
  await expect(card).toContainText('Active: default')
  const refused = await page.request.put('/__pglite/server', {
    headers: { authorization: 'Bearer not-a-transfer' },
    data: 'not a backup',
  })
  expect(refused.status()).toBe(401)
  await card.getByLabel('New database name').fill(name)
  await card.getByLabel('Backup format').selectOption('sql')
  await card.getByLabel('Backup file').setInputFiles({
    name: 'review.sql',
    mimeType: 'text/plain',
    buffer: Buffer.from('CREATE TABLE review(v int); INSERT INTO review VALUES (7);'),
  })
  await card.getByRole('button', { name: 'Restore as new' }).click()
  const copy = card.getByRole('listitem').filter({ hasText: name })
  await expect(copy).toBeVisible({ timeout: 15000 })
  const other = await page.context().newPage()
  await other.goto(page.url())
  const stale = await openDock(other)
  await stale.getByRole('button', { name: 'Databases', exact: true }).click()
  await expect(stale.getByRole('region', { name: 'Server databases' })).toContainText(
    'Active: default',
  )
  page.once('dialog', (dialog) => dialog.accept())
  await copy.getByRole('button', { name: 'Switch' }).click()
  await expect(card).toContainText(`Active: ${name}`)
  await expect(copy.getByRole('button', { name: 'Delete' })).toHaveCount(0)

  await stale.getByRole('button', { name: 'SQL', exact: true }).click()
  await expect(stale.locator('form')).toContainText('Active: default')
  await stale.getByRole('textbox').fill('UPDATE review SET v = 123')
  await stale.getByRole('button', { name: 'Run' }).click()
  await expect(stale.locator('pre.error')).toContainText(/selection changed/i)
  await stale.getByRole('button', { name: 'Tools' }).click()
  const action = stale.getByRole('listitem').filter({ hasText: 'fixture-development-marker' })
  await action.getByRole('button', { name: 'Run' }).click()
  await expect(action.locator('pre.error')).toContainText(/selection changed/i)
  if (test.info().project.name === 'devtools-socket') {
    const reset = stale.getByRole('listitem').filter({ hasText: 'reset-database' })
    const confirmation = other.waitForEvent('dialog')
    const clicking = reset.getByRole('button', { name: 'Run' }).click()
    const dialog = await confirmation
    expect(dialog.message()).toContain('default')
    await dialog.accept()
    await clicking
    await expect(reset.locator('pre.error')).toContainText(/selection changed/i)
  }
  await stale.getByRole('button', { name: 'Databases', exact: true }).click()
  await stale.getByRole('button', { name: 'Refresh' }).click()
  await expect(stale.getByRole('region', { name: 'Server databases' })).toContainText(
    `Active: ${name}`,
  )
  await other.close()
  const download = page.waitForEvent('download')
  await card.getByRole('button', { name: 'Download snapshot' }).click()
  const saved = await download
  expect(saved.suggestedFilename()).toMatch(/\.tar\.gz$/)
  expect(await saved.failure()).toBeNull()
  const sql = page.waitForEvent('download', { timeout: 15000 })
  await card.getByRole('button', { name: 'Download SQL' }).click()
  expect(await readFile(await (await sql).path(), 'utf8')).toContain('public.review')
  await dock.getByRole('button', { name: 'SQL', exact: true }).click()
  await dock.getByRole('textbox').fill('SELECT v FROM review')
  await dock.getByRole('button', { name: 'Run' }).click()
  await expect(dock.getByRole('cell')).toHaveText('7')

  await dock.getByRole('button', { name: 'Databases', exact: true }).click()
  await card.getByLabel('Backup format').selectOption('sql')
  await card.getByLabel('Backup file').setInputFiles({
    name: 'replace.sql',
    mimeType: 'text/plain',
    buffer: Buffer.from('CREATE TABLE review(v int); INSERT INTO review VALUES (8);'),
  })
  page.once('dialog', (dialog) => dialog.accept())
  await card.getByRole('button', { name: 'Replace active' }).click()
  await expect(card.getByLabel('Backup format')).toHaveValue('snapshot', { timeout: 15000 })
  await expect(card).toContainText(`Active: ${name}`)
  await dock.getByRole('button', { name: 'SQL', exact: true }).click()
  await dock.getByRole('textbox').fill('SELECT v FROM review')
  await dock.getByRole('button', { name: 'Run' }).click()
  await expect(dock.getByRole('cell')).toHaveText('8')

  await dock.getByRole('button', { name: 'Databases', exact: true }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await card
    .getByRole('listitem')
    .filter({ hasText: 'default' })
    .getByRole('button', { name: 'Switch' })
    .click()
  await expect(card).toContainText('Active: default')
  page.once('dialog', (dialog) => dialog.dismiss())
  await copy.getByRole('button', { name: 'Delete' }).click()
  await expect(copy).toBeVisible()
  page.once('dialog', (dialog) => dialog.accept())
  await copy.getByRole('button', { name: 'Delete' }).click()
  await expect(copy).toHaveCount(0)
}
