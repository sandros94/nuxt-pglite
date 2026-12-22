import { PGlite } from '@electric-sql/pglite'
import { worker } from '@electric-sql/pglite/worker'

import config from '#pglite/worker-config'

// Extensions cannot be posted from the main thread, so they come from the worker's own part of the config.
const starting = worker({
  init: (options) => PGlite.create({ ...options, extensions: config.extensions }),
})
if (import.meta.dev) void starting.catch(reportError)
