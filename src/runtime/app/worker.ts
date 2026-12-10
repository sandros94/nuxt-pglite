import { PGlite } from '@electric-sql/pglite'
import { worker } from '@electric-sql/pglite/worker'

import config from '#pglite/worker-config'

/**
 * Extensions cannot be posted from the main thread, so they come from the
 * worker's own part of the config.
 */
void worker({
  init: (options) => PGlite.create({ ...options, extensions: config.extensions }),
})
