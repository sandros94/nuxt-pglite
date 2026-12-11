/**
 * `nuxt-pglite/core`: the config helpers and the instance provider, usable
 * outside Nuxt and in the browser.
 */
export { definePGliteConfig, resolvePGliteConfig } from './config'
export type {
  EnvOverrides,
  PGliteConfig,
  PGliteEnv,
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
export type { PGliteAction, PGliteActionInfo, PGliteActionSide } from './actions'
export { createPGliteProvider } from './provider'
export type {
  Closable,
  InitScope,
  PGliteProvider,
  PGliteProviderConfigOptions,
  PGliteProviderOptions,
} from './holder'
