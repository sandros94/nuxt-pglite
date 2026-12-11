/**
 * `#pglite/app`: the in-browser instance and the live-query composables,
 * auto-imported in the app when `pglite.app.enabled` is set.
 */
export { pglite, usePGlite } from './pglite'
export type { PGliteAppInstance } from './pglite'
export { useLiveIncrementalQuery, useLiveQuery } from './live-query'
