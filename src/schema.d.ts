import type { ModuleHooks, ModuleOptions, ModuleRuntimeConfig } from './types'

/**
 * For the module's own sources only: consumers get the augmentation
 * module-builder emits into `dist/types.d.mts`.
 *
 * - Keep it imported by nothing, or the stubbed `dist/` pulls it into a
 *   consumer, where it clashes with the keys Nuxt generates from config.
 * - Own members, not `extends`: conflicting bases silently resolve to
 *   whichever comes first.
 * - `nuxt/schema`, not `@nuxt/schema`: only the former reaches what
 *   `useRuntimeConfig` from `nuxt/server` returns.
 */
declare module 'nuxt/schema' {
  interface RuntimeConfig {
    pglite: ModuleRuntimeConfig['pglite']
  }
}

declare module '@nuxt/schema' {
  interface NuxtConfig {
    pglite?: ModuleOptions
  }
  interface NuxtHooks {
    'pglite:devtools:actions': ModuleHooks['pglite:devtools:actions']
    'pglite:devtools:prompt': ModuleHooks['pglite:devtools:prompt']
  }
}
