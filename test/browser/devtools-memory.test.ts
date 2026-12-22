import { expect, test } from '@nuxt/test-utils/playwright'

test('keeps main-thread memory local to each tab', async ({ goto, page }) => {
  await goto('/', { waitUntil: 'hydration' })
  const rows = page.getByTestId('items').getByRole('listitem')
  await expect(rows).toHaveCount(1)
  await page.getByTestId('add').click()
  await expect(rows).toHaveCount(2)

  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(other.getByTestId('items').getByRole('listitem')).toHaveCount(1)
  await expect(rows).toHaveCount(2)
})

test('reuses the open instance without looking up stored copies again', async ({ goto, page }) => {
  await goto('/', { waitUntil: 'hydration' })
  const rows = page.getByTestId('items').getByRole('listitem')
  await expect(rows).toHaveCount(1)
  await page.evaluate(() => {
    indexedDB.databases = () => Promise.reject(new Error('Unexpected database discovery'))
  })
  await page.getByTestId('add').click()
  await expect(rows).toHaveCount(2)
})
