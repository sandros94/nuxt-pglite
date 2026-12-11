/**
 * `#pglite/app` while `pglite.app` is disabled: `usePGlite()` rejects
 * and the live-query composables throw, each naming the option to set.
 */
/** The type of the in-browser instance: there is none while the app side is disabled. */
export type PGliteAppInstance = never

const message =
  '[nuxt-pglite] `pglite.app` is disabled, so there is no PGlite instance in the browser: set `pglite.app.enabled` in `nuxt.config`.'

export function usePGlite(): Promise<never> {
  return Promise.reject(new Error(message))
}

export const pglite = {
  use: usePGlite,
  instance: undefined,
  close: () => Promise.resolve(),
}

function disabled(): never {
  throw new Error(message)
}

export const useLiveQuery = Object.assign(() => disabled(), { sql: disabled })
export const useLiveIncrementalQuery = disabled
