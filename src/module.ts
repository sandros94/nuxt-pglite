import { createResolver, defineNuxtModule, useLogger } from '@nuxt/kit'
import type { NuxtModule } from '@nuxt/schema'
import defu from 'defu'

import { setupApp } from './app'
import { setupConfig, watchConfigFiles } from './config'
import { setupDev } from './dev'
import { setupServer } from './server'
import type { ResolvedModuleOptions } from './options'
import type { ModuleOptions } from './types'

export type * from './types'

const DEFAULTS: ResolvedModuleOptions = {
  app: {
    enabled: false,
    options: {},
    eager: false,
    worker: true,
  },
  server: {
    enabled: true,
    options: {},
    eager: false,
  },
  socket: false,
  devtools: true,
}

// Typed explicitly: the emitted declaration cannot name `NuxtModule` portably otherwise (TS2883).
const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: 'nuxt-pglite',
    configKey: 'pglite',
    compatibility: {
      nuxt: '>=4.7.0',
      nitro: '^2.13.0 || >=3.0.1-0 <3.0.2 || >=3.0.261029-0',
    },
  },
  defaults: DEFAULTS,
  async setup(userOptions, nuxt) {
    const resolver = createResolver(import.meta.url)
    // Nuxt already merges `defaults`, but types the result shallowly.
    const options: ResolvedModuleOptions = defu(userOptions, DEFAULTS)
    if ('client' in userOptions) {
      useLogger('nuxt-pglite').warn('`pglite.client` is no longer read: set `pglite.app` instead.')
    }

    const runtimeDir = resolver.resolve('./runtime')
    nuxt.options.build.transpile.push(runtimeDir)
    for (const entry of ['core', 'socket', 'migrations', 'server', 'app']) {
      nuxt.options.alias[`#pglite/${entry}`] = resolver.resolve(runtimeDir, entry)
    }
    for (const side of ['server', 'app'] as const) {
      if (!options[side].enabled) {
        nuxt.options.alias[`#pglite/${side}`] = resolver.resolve(runtimeDir, side, 'disabled')
      }
    }

    const files = await setupConfig(userOptions, nuxt, resolver)
    const server = await setupServer(options, files, nuxt, resolver)
    await setupApp(options, files, nuxt, resolver)

    /**
     * Keep `setupDev` a static import: a dynamic one splits it into a shared
     * chunk, from where `import.meta.url` no longer finds `runtime/`.
     */
    if (nuxt.options.dev) {
      // The socket's instance lives in this process, where only a restart recreates it.
      watchConfigFiles(nuxt, files, { restartOnServerChange: server.socket !== undefined })
      await setupDev(options, nuxt, resolver, server)
    }
  },
})

export default module
