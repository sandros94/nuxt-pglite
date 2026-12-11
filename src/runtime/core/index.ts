/**
 * `nuxt-pglite/core`: the config helpers and the instance provider, usable
 * outside Nuxt and in the browser.
 */
export { definePGliteConfig, resolvePGliteConfig } from './config'
export type {
  PGliteConfig,
  PGliteEnvOverrides,
  PGliteHookContext,
  PGliteHooks,
  PGliteInstanceFor,
  PGliteRuntimeConfig,
  PGliteWorkerConfig,
  PGliteWorkerInstanceFor,
  ResolvePGliteConfigOptions,
  ResolvedPGliteConfig,
  ResolvedPGliteWorkerConfig,
  SerializablePGliteOptions,
  SerializablePGliteWorkerOptions,
} from './config'
export type { PGliteAction } from './actions'
export { createPGliteProvider } from './provider'
export type {
  PGliteClosable,
  PGliteInitScope,
  PGliteProvider,
  PGliteProviderHostOptions,
  PGliteProviderOptions,
} from './holder'
