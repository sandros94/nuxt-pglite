import { expect, test } from '@nuxt/test-utils/playwright'
import { readFile } from 'node:fs/promises'

import { DEVTOOLS_TOKEN } from '../../playwright.config'
import { openDock, presentToken } from './devtools'

test('backs up, forks and replaces the browser database across reloads', async ({ page, goto }, {
  project,
}) => {
  test.setTimeout(90_000)
  await page.addInitScript(presentToken, DEVTOOLS_TOKEN)
  await goto('/', { waitUntil: 'hydration' })
  const rows = page.getByTestId('items').getByRole('listitem')
  await expect(rows).toHaveCount(1)
  const other = project.name === 'devtools-app' ? await page.context().newPage() : undefined
  if (other) {
    await other.goto(page.url())
    await expect(other.getByTestId('items').getByRole('listitem')).toHaveCount(1)
  }
  const dock = await openDock(page)
  const card = dock.getByRole('region', { name: 'App databases' })
  await dock.getByRole('button', { name: 'Databases', exact: true }).click()
  await expect(card).toContainText('Active: default')
  const downloading = page.waitForEvent('download')
  await card.getByRole('button', { name: 'Download snapshot' }).click()
  const file = await downloading
  const backup = await readFile(await file.path())
  expect(backup.byteLength).toBeGreaterThan(0)
  const sql = page.waitForEvent('download', { timeout: 15000 })
  await card.getByRole('button', { name: 'Download SQL' }).click()
  expect(await readFile(await (await sql).path(), 'utf8')).toContain('public.items')
  await card.getByLabel('New database name').fill('feature/search')
  await card.getByRole('button', { name: 'Fork active' }).click()
  const copy = card.getByRole('listitem').filter({ hasText: 'feature/search' })
  await expect(copy).toBeVisible()
  await page.getByTestId('add').click({ force: true })
  await expect(rows).toHaveCount(2)
  const switchTo = async (name: string) => {
    const loaded = page.waitForEvent('domcontentloaded')
    const second = other?.waitForEvent('domcontentloaded')
    page.once('dialog', (dialog) => dialog.accept())
    await card
      .getByRole('listitem')
      .filter({ hasText: name })
      .getByRole('button', { name: 'Switch' })
      .click()
    await Promise.all([loaded, second])
    await openDock(page)
    await expect(card).toContainText(`Active: ${name}`)
  }
  await switchTo('feature/search')
  await expect(rows).toHaveCount(1)
  if (other) await expect(other.getByTestId('items').getByRole('listitem')).toHaveCount(1)
  await switchTo('default')
  await expect(rows).toHaveCount(2)
  await card
    .getByLabel('Backup file')
    .setInputFiles({ name: 'saved.tar.gz', mimeType: 'application/gzip', buffer: backup })
  page.once('dialog', (dialog) => dialog.accept())
  await card.getByRole('button', { name: 'Replace active' }).click()
  await expect(rows).toHaveCount(1, { timeout: 15000 })
  if (other) await expect(other.getByTestId('items').getByRole('listitem')).toHaveCount(1)
  await openDock(page)
  await expect(card.getByRole('listitem')).toHaveCount(2)
  // Hold a real connection until IndexedDB reports that the deletion is blocked.
  const blocked = await page.evaluateHandle(async () => {
    const key = Object.keys(localStorage).find(
      (id) => localStorage.getItem(id) === JSON.stringify('feature/search'),
    )
    const saved = key && (await indexedDB.databases()).find(({ name }) => name?.endsWith(key))
    if (!saved || !saved.name) throw new Error('Missing copy')
    const request = indexedDB.open(saved.name)
    const connection = await new Promise<IDBDatabase>((resolve, reject) => {
      request.addEventListener('success', () => resolve(request.result))
      request.addEventListener('error', () => reject(request.error))
    })
    const remove = indexedDB.deleteDatabase.bind(indexedDB)
    const state = { blocked: false }
    indexedDB.deleteDatabase = (name) => {
      const deletion = remove(name)
      deletion.addEventListener('blocked', () => {
        state.blocked = true
        connection.close()
      })
      return deletion
    }
    return state
  })
  page.once('dialog', (dialog) => dialog.accept())
  await copy.getByRole('button', { name: 'Delete' }).click()
  await expect.poll(() => blocked.evaluate((state) => state.blocked)).toBe(true)
  await expect(copy).toHaveCount(0)
})

test('repairs a damaged browser selection without opening the configured database', async ({
  page,
  goto,
}) => {
  await page.addInitScript(presentToken, DEVTOOLS_TOKEN)
  await goto('/', { waitUntil: 'hydration' })
  const rows = page.getByTestId('items').getByRole('listitem')
  await expect(rows).toHaveCount(1)
  const dock = await openDock(page)
  const card = dock.getByRole('region', { name: 'App databases' })
  await dock.getByRole('button', { name: 'Databases', exact: true }).click()
  await card.getByLabel('New database name').fill('keep')
  await card.getByRole('button', { name: 'Fork active' }).click()
  await expect(card).toContainText('keep')
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => /^nuxt-pglite-\w+-active$/.test(name))
    if (!key) throw new Error('Missing selection')
    localStorage.setItem(key, '{')
  })
  await page.reload()
  await openDock(page)
  await expect(card).toContainText('Choose a database to resume')
  await expect(card.getByRole('button', { name: 'Download snapshot' })).toBeDisabled()
  await expect(rows).toHaveCount(0)
  const loaded = page.waitForEvent('domcontentloaded')
  page.once('dialog', (dialog) => dialog.accept())
  await card
    .getByRole('listitem')
    .filter({ hasText: 'keep' })
    .getByRole('button', { name: 'Switch' })
    .click()
  await loaded
  await expect(rows).toHaveCount(1)
  await openDock(page)
  await expect(card).toContainText('Active: keep')
})
