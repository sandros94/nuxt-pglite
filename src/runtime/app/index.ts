/**
 * `#pglite/app`: the in-browser instance and the live-query composables,
 * auto-imported in the app when `pglite.app.enabled` is set.
 */
export type { PGliteAppAction, PGliteAppConfig, PGliteAppInstanceFor } from '../core/config'
export { pglite, usePGlite } from './pglite'
export { useLiveIncrementalQuery, useLiveQuery } from './live-query'
