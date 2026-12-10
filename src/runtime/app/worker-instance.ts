import { PGliteWorker } from '@electric-sql/pglite/worker'

import type { PGliteAppWorkerInstanceFor } from '../core/config'
import config from '#pglite/app-config'

/**
 * `#pglite/app-instance` by default: starts the worker and returns its
 * instance. Functions cannot be posted to the worker, which loads
 * `extensions` from its own part of the config.
 */
export function createInstance(): Promise<PGliteAppWorkerInstanceFor<typeof config>> {
  const {
    init: _init,
    dispose: _dispose,
    devtoolsActions: _actions,
    extensions: _workerExtensions,
    mainThreadExtensions,
    ...options
  } = config

  return PGliteWorker.create(
    new Worker(new URL('./worker', import.meta.url), { type: 'module', name: 'pglite' }),
    { ...options, extensions: mainThreadExtensions },
  )
}
