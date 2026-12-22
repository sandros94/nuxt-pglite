import { PGlite } from '@electric-sql/pglite'

import type { MainThreadInstanceFor } from './config'
import config from '#pglite/app-config'
import workerConfig from '#pglite/worker-config'

/** `#pglite/app-instance` while `pglite.app.worker` is off: creates the instance in the tab, with the extensions of both parts of the config. `id` and `meta` are worker options, so this leaves them out. */
export function createInstance(
  dataDir?: string,
  loadDataDir?: Blob,
): Promise<MainThreadInstanceFor<typeof config>> {
  const {
    init: _init,
    dispose: _dispose,
    devtoolsActions: _actions,
    extensions: _workerExtensions,
    mainThreadExtensions,
    id: _id,
    meta: _meta,
    ...options
  } = config

  // The two parts of the config are typed apart, so this states the type of their extensions together.
  return PGlite.create({
    ...options,
    ...(dataDir || loadDataDir ? { dataDir: dataDir ?? config.dataDir, loadDataDir } : {}),
    ...(loadDataDir ? { relaxedDurability: false } : {}),
    extensions: { ...workerConfig.extensions, ...mainThreadExtensions },
  }) as Promise<MainThreadInstanceFor<typeof config>>
}
