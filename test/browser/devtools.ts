import { expect } from '@nuxt/test-utils/playwright'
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

  /**
   * The DevTools panel selects its own page once it has loaded it, over a dock of its
   * group selected before. That page loads with the panel, which the first selection opens.
   */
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
