import { expect, test } from '@nuxt/test-utils/playwright'

import { DEVTOOLS_TOKEN } from '../../playwright.config'
import { exerciseDatabases, openDock, presentToken } from './devtools'

interface Fixture {
  /** A query whose answer only the fixture's server instance gives. */
  query: string
  cells: string[]
  /** A table of the instance, and what `/api/query` answers while it stands. */
  table: string
  answer: Record<string, unknown>
}

const FIXTURES: Record<string, Fixture> = {
  'devtools': {
    // Two once the action of the development override has run.
    query: 'SELECT count(*)::int FROM greetings',
    cells: ['2'],
    table: 'greetings',
    answer: { greeting: 'from nuxt.config' },
  },
  'devtools-nitro3': {
    query: 'SELECT name FROM items',
    cells: ['PGlite'],
    table: 'items',
    answer: { embedding: '[1,2,3]' },
  },
}

test('keeps the keys the development override does not set', async ({ request }, { project }) => {
  test.skip(project.name !== 'devtools', 'the fixture whose override leaves a key to the base')

  const answer = await request.get('/api/query')

  expect(await answer.json()).toMatchObject({ greeting: 'from nuxt.config' })
})

test('answers the Nuxt process alone on the endpoint behind the DevTools dock', async ({
  request,
}, { project }) => {
  const { table, answer } = FIXTURES[project.name]!
  const query = `DROP TABLE ${table}`

  // What a page of any site can send without the browser asking first.
  const fromAnotherSite = await request.post('/__pglite/server', {
    headers: { origin: 'https://another.example' },
    form: { query },
  })
  const withAGuess = await request.post('/__pglite/server', {
    headers: { authorization: 'Bearer a-guess' },
    data: { query },
  })
  const description = await request.get('/__pglite/server')

  expect([fromAnotherSite.status(), withAGuess.status(), description.status()]).toEqual([
    401, 401, 401,
  ])
  expect(await (await request.get('/api/query')).json()).toMatchObject(answer)
})

test('reaches the server instance in Nitro from the DevTools dock', async ({ page, goto }, {
  project,
}) => {
  const { query, cells } = FIXTURES[project.name]!
  await page.addInitScript(presentToken, DEVTOOLS_TOKEN)
  await goto('/', { waitUntil: 'hydration' })
  const dock = await openDock(page)

  await dock.getByRole('button', { name: 'Tools' }).click()
  const action = dock.getByRole('listitem').filter({ hasText: 'fixture-development-marker' })
  await action.getByRole('button', { name: 'Run' }).click()
  await expect(action.locator('pre:not(.error)')).toBeAttached()

  await dock.getByRole('button', { name: 'SQL' }).click()
  await dock.getByRole('textbox').fill(query)
  await dock.getByRole('button', { name: 'Run' }).click()
  await expect(dock.getByRole('cell')).toHaveText(cells)
})

test('manages independent databases in Nitro', async ({ page, goto }) => {
  await page.addInitScript(presentToken, DEVTOOLS_TOKEN)
  await goto('/', { waitUntil: 'hydration' })
  await exerciseDatabases(page, await openDock(page))
})

test('runs nothing for a browser DevTools has not authorized', async ({ page, goto }, {
  project,
}) => {
  test.skip(project.name !== 'devtools', 'DevTools decides, whatever serves the instance')
  await goto('/', { waitUntil: 'hydration' })
  // oxlint-disable-next-line no-underscore-dangle -- where DevTools keeps the client of the app's page
  await page.waitForFunction(() => window.__DEVFRAME_HUB_CLIENT_CONTEXT__ !== undefined)

  // Past the dock, as any script of the app could call the server.
  const refusals = await page.evaluate(
    async ([sql, id]) => {
      // oxlint-disable-next-line no-underscore-dangle -- where DevTools keeps the client of the app's page
      const { rpc } = window.__DEVFRAME_HUB_CLIENT_CONTEXT__!

      const calls = await Promise.allSettled([
        rpc.call('nuxt-pglite:database', { type: 'backup', format: 'snapshot' }),
        rpc.call('nuxt-pglite:query', sql),
        rpc.call('nuxt-pglite:run-action', 'server', id),
      ])
      return calls.map((call) => (call.status === 'rejected' ? String(call.reason) : 'answered'))
    },
    ["INSERT INTO greetings VALUES ('planted')", 'seed'],
  )
  expect(refusals).toEqual([
    expect.stringContaining('Not authorized'),
    expect.stringContaining('Not authorized'),
    expect.stringContaining('Not authorized'),
  ])

  // The dock's page, which DevTools does not list for such a browser, in a frame the app adds.
  await page.evaluate(() => {
    const frame = document.createElement('iframe')
    frame.src = '/__nuxt-pglite'
    document.body.append(frame)
  })
  const embedded = page.frameLocator('iframe[src="/__nuxt-pglite"]')
  await expect(embedded.getByRole('status')).toContainText('has not authorized this browser')
  await expect(embedded.getByRole('button', { name: 'Tools' })).toHaveCount(0)

  await page.evaluate(presentToken, DEVTOOLS_TOKEN)
  await goto('/', { waitUntil: 'hydration' })
  const dock = await openDock(page)
  await dock.getByRole('button', { name: 'SQL' }).click()
  await dock.getByRole('textbox').fill("SELECT count(*)::int FROM greetings WHERE text = 'planted'")
  await dock.getByRole('button', { name: 'Run' }).click()
  await expect(dock.getByRole('cell')).toHaveText(['0'])
})
