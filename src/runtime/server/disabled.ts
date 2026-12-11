/** `#pglite/server` while `pglite.server` is disabled: `usePGlite()` rejects. */

/** The type of the server instance: there is none while the server side is disabled. */
export type PGliteServerInstance = never

const message =
  '[nuxt-pglite] `pglite.server` is disabled: `usePGlite()` has no instance. Enable it, or connect to `useRuntimeConfig().pglite.url` if you are using the development socket.'

export function usePGlite(): Promise<never> {
  return Promise.reject(new Error(message))
}

export const pglite = {
  use: usePGlite,
  instance: undefined,
  close: () => Promise.resolve(),
}
