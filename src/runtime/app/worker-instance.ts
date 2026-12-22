import { PGliteWorker } from '@electric-sql/pglite/worker'

import type { PGliteWorkerInstanceFor } from '../core/config'
import config from '#pglite/app-config'

/** `#pglite/app-instance` by default: starts the worker and returns its instance. Functions cannot be posted to the worker, which loads `extensions` from its own part of the config. */
export function createInstance(
  dataDir?: string,
  loadDataDir?: Blob,
): Promise<PGliteWorkerInstanceFor<typeof config>> {
  const {
    init: _init,
    dispose: _dispose,
    devtoolsActions: _actions,
    extensions: _workerExtensions,
    mainThreadExtensions,
    ...options
  } = config

  const worker = new Worker(new URL('./worker', import.meta.url), {
    type: 'module',
    name: 'pglite',
  })
  const opening = PGliteWorker.create(worker, {
    ...options,
    ...(dataDir || loadDataDir ? { dataDir: dataDir ?? config.dataDir, loadDataDir } : {}),
    ...(dataDir && options.id ? { id: `${options.id}:${dataDir}` } : {}),
    ...(loadDataDir ? { relaxedDurability: false } : {}),
    extensions: mainThreadExtensions,
  })
  if (!import.meta.dev) return opening

  // A failed leader cannot resolve waitReady. Release the worker so another selection can start.
  const listener = new AbortController()
  const failure = new Promise<never>((_, reject) => {
    worker.addEventListener(
      'error',
      (event) => reject(new Error(event.message || 'The PGlite worker failed to start.')),
      { signal: listener.signal },
    )
  })
  return Promise.race([
    opening.then(async (pg) => {
      await pg.waitReady
      return pg
    }),
    failure,
  ])
    .catch((error: unknown) => {
      worker.terminate()
      throw error
    })
    .finally(() => listener.abort())
}
