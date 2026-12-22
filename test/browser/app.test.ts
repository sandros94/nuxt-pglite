import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useTestContext, waitForHydration } from '@nuxt/test-utils/e2e'
import { expect, test } from '@nuxt/test-utils/playwright'
import type { Page } from '@playwright/test'

import type { PGliteDevtoolsBridge } from '../../src/runtime/app/plugins/devtools.client'

interface AppRoot extends Element {
  __vue_app__: { config: { globalProperties: { $nuxt: Record<symbol, PGliteDevtoolsBridge> } } }
}

test.describe('the instance in a page', () => {
  // A new browser context starts from an empty IndexedDB, where the app creates its database from scratch. These tests go on in one page, so each project pays for that once.
  test.describe.configure({ mode: 'serial' })

  let page: Page
  test.beforeAll(async ({ browser }) => {
    page = await (await browser.newContext()).newPage()
  })
  test.afterAll(() => page.context().close())

  test('creates the instance from the app config, and keeps its data across a reload', async ({
    baseURL,
  }) => {
    await page.goto(baseURL!)
    await waitForHydration(page, baseURL!, 'hydration')
    const items = page.getByTestId('items').getByRole('listitem')

    // Written by `init`, with a value the config computes from a CommonJS package.
    await expect(items).toHaveText(['due 2026-01-08'])
    // Computed by an extension package the config imports.
    await expect(page.getByTestId('distance')).toHaveText('2')

    // The list is a live query.
    await page.getByTestId('add').click()
    await expect(items).toHaveText(['due 2026-01-08', 'added 1'])

    await page.reload()
    await expect(items).toHaveText(['due 2026-01-08', 'added 1'])
  })

  test('shares the instance between tabs', async () => {
    test.skip(
      test.info().project.name === 'main-thread',
      'tabs share the instance through its worker',
    )
    const other = await page.context().newPage()
    await other.goto(page.url())
    const items = other.getByTestId('items').getByRole('listitem')
    await expect(items).toHaveText(['due 2026-01-08', 'added 1'])

    await page.getByTestId('add').click()

    await expect(items).toHaveText(['due 2026-01-08', 'added 1', 'added 2'])
    await other.close()
  })

  test('describes the instance and runs an app action for the DevTools tab', async () => {
    test.skip(test.info().project.name !== 'dev', 'DevTools is development tooling')

    // The page loads the worker's part of the config once the tab asks, and not before.
    const workerConfig = page.waitForRequest(/pglite-config=worker/, { timeout: 5000 })
    // The same path the DevTools iframe takes: the app's `NuxtApp`, under a `Symbol.for()` key.
    const { info, outcome } = await page.evaluate(async () => {
      const root = document.querySelector<AppRoot>('#__nuxt')!
      // oxlint-disable-next-line no-underscore-dangle -- where Vue keeps the app of a mounted element
      const nuxtApp = root.__vue_app__.config.globalProperties.$nuxt
      const bridge = nuxtApp[Symbol.for('nuxt-pglite:devtools')]!

      return { info: await bridge.describe(), outcome: await bridge.run('count') }
    })

    await workerConfig
    // The worker's extensions, then the ones of the tab.
    expect(info.extensions).toEqual(['vector', 'live'])
    expect(outcome).toEqual({ ok: true, result: { count: 3 } })
  })
})

test('loads no file but the config files through their loader', async ({ request }, {
  project,
}) => {
  test.skip(project.name !== 'dev', 'the dev server answers a request for a source file')
  const directory = await mkdtemp(join(tmpdir(), 'nuxt-pglite-'))
  const file = join(directory, 'pglite.config.ts')
  await writeFile(file, "export default { init: () => 'of-another-project' }\n")

  const answer = await request.get(`/_nuxt/@fs${file}?pglite-config=app&lang.ts`)
  await rm(directory, { recursive: true })

  expect([answer.status(), await answer.text()]).toEqual([
    403,
    expect.not.stringContaining('of-another-project'),
  ])
})

test('ships the PGlite engine in the worker bundle alone', async ({ baseURL }, { project }) => {
  test.skip(project.name !== 'build', 'the build with a worker')

  const scripts = await readScripts(baseURL)

  expect(scripts.filter(hasEngine).map(({ file }) => file)).toEqual([
    expect.stringMatching(/^worker-/),
  ])
})

test('builds no worker with `pglite.app.worker` off, and ships the engine with the app', async ({
  baseURL,
}, { project }) => {
  test.skip(project.name !== 'main-thread', 'the build without a worker')

  const scripts = await readScripts(baseURL)

  expect(scripts.filter(({ file }) => file.startsWith('worker-'))).toEqual([])
  expect(scripts.filter(hasEngine)).toHaveLength(1)
})

test('leaves the development override out of what the browser loads', async ({ baseURL }, {
  project,
}) => {
  test.skip(project.name !== 'build', 'a build applies the production override')

  const code = (await readScripts(baseURL)).map((script) => script.code).join('\n')

  expect(code).toContain('CREATE TABLE IF NOT EXISTS items')
  expect(code).not.toContain('Count the items')
  expect(code).not.toContain('pg_dump.wasm')
  expect(code).not.toContain('Choose a database in Nuxt DevTools')
  expect(code).not.toContain('The PGlite worker failed to start.')
})

interface Script {
  file: string
  code: string
}

/** The scripts the build serves. `served` is the `baseURL` fixture, which makes the build the current one. */
async function readScripts(served: string | undefined): Promise<Script[]> {
  expect(served).toBeDefined()
  // test-utils builds into a temporary build directory and outputs under it.
  const assets = join(useTestContext().nuxt!.options.buildDir, 'output/public/_nuxt')
  const files = (await readdir(assets)).filter((file) => file.endsWith('.js'))

  return Promise.all(
    files.map(async (file) => ({ file, code: await readFile(join(assets, file), 'utf8') })),
  )
}

/** The engine is the code that locates its WebAssembly file. */
function hasEngine({ code }: Script) {
  return /pglite\.[\w-]+\.wasm/.test(code)
}
