import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useTestContext } from '@nuxt/test-utils/e2e'
import { expect, test } from '@nuxt/test-utils/playwright'

import type { PGliteDevtoolsBridge } from '../../src/runtime/app/plugins/devtools.client'

interface AppRoot extends Element {
  __vue_app__: { config: { globalProperties: { $nuxt: Record<symbol, PGliteDevtoolsBridge> } } }
}

// Each test gets its own browser context, so IndexedDB starts empty.
test('creates the instance from the app config, and keeps its data across a reload', async ({
  page,
  goto,
}) => {
  await goto('/', { waitUntil: 'hydration' })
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

test('shares the instance between tabs', async ({ page, goto, context }, { project }) => {
  test.skip(project.name === 'main-thread', 'tabs share the instance through its worker')
  await goto('/', { waitUntil: 'hydration' })
  const other = await context.newPage()
  await other.goto(page.url())
  const items = other.getByTestId('items').getByRole('listitem')
  await expect(items).toHaveCount(1)

  await page.getByTestId('add').click()

  await expect(items).toHaveText(['due 2026-01-08', 'added 1'])
})

test('runs an app action for the DevTools tab', async ({ page, goto }, { project }) => {
  test.skip(project.name !== 'dev', 'DevTools is development tooling')
  await goto('/', { waitUntil: 'hydration' })
  await expect(page.getByTestId('items').getByRole('listitem')).toHaveCount(1)

  /**
   * The same path the DevTools iframe takes: the app's `NuxtApp`, under a
   * `Symbol.for()` key.
   */
  const outcome = await page.evaluate(() => {
    const root = document.querySelector<AppRoot>('#__nuxt')!
    // oxlint-disable-next-line no-underscore-dangle -- where Vue keeps the app of a mounted element
    const nuxtApp = root.__vue_app__.config.globalProperties.$nuxt
    return nuxtApp[Symbol.for('nuxt-pglite:devtools')]!.run('count')
  })

  expect(outcome).toEqual({ ok: true, result: { count: 1 } })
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
