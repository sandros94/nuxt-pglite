import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import type { NitroModule } from 'nitro/types'

/**
 * Not `nuxt-pglite/core` and `nuxt-pglite/socket`: Nitro loads this file through
 * jiti, and in the monorepo the stub's exports point at `.js` files that exist
 * only as `.ts`. A published install can use the package paths.
 */
import { createPGliteProvider, resolvePGliteServerConfig } from '../../../src/runtime/core'
import { createPGliteSocketServer } from '../../../src/runtime/socket'

import config from '../server/pglite.config'

// In the Nitro process, not the dev worker, so the socket survives reloads.
export default {
  name: 'pglite-socket',
  async setup(nitro) {
    /**
     * Vitest runs Nitro in dev mode too. The suite brings its own database,
     * which this socket would shadow by claiming `DATABASE_URL` first.
     */
    if (!nitro.options.dev || process.env.VITEST) {
      return
    }
    const dataDir = resolve(nitro.options.rootDir, '.data/pglite')
    // PGlite creates `dataDir` itself, but not its parents.
    await mkdir(dirname(dataDir), { recursive: true })
    const pglite = createPGliteProvider(
      resolvePGliteServerConfig(config, { options: { dataDir }, dev: true }),
    )
    const server = await createPGliteSocketServer(await pglite.use(), { port: 5457 }).listen()
    process.env.DATABASE_URL ||= server.url
    nitro.logger.info(`PGlite socket listening at ${server.url}`)
    nitro.hooks.hook('close', async () => {
      await server.close()
      await pglite.close()
    })
  },
} satisfies NitroModule
