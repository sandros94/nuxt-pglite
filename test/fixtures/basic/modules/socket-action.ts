import { defineNuxtModule } from 'nuxt/kit'

import type { ModuleHooks } from '../../../../src/types'

// The fixture loads the module by its path, which brings no types for its hooks.
declare module '@nuxt/schema' {
  interface NuxtHooks {
    'pglite:devtools:actions': ModuleHooks['pglite:devtools:actions']
  }
}

/** A socket action as another module adds one, for the browser tests that turn the development socket on. */
export default defineNuxtModule({
  meta: { name: 'basic-fixture-socket-action' },
  setup(_options, nuxt) {
    nuxt.hook('pglite:devtools:actions', (actions) => {
      actions.push({
        id: 'child-process',
        label: 'basic-fixture-socket-marker',
        run: async ({ env, terminals }) => {
          if (!terminals) {
            return 'Nuxt DevTools has no terminals here.'
          }
          const session = await terminals.startChildProcess(
            {
              command: process.execPath,
              args: ['-e', 'console.log(`child reached ${process.env.DATABASE_URL}`)'],
              env,
            },
            { id: 'basic-fixture-child-process', title: 'Child process' },
          )
          const { stdout } = await session.getResult()
          terminals.remove(session)
          return stdout.trim()
        },
      })
    })
  },
})
