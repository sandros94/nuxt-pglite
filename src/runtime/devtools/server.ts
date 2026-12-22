import type { Extensions, PGlite } from '@electric-sql/pglite'

import type { ResolvedPGliteConfig } from '../core/config'
import type { PGliteProviderHostOptions } from '../core/holder'
import { createPGlite } from '../core/instance'
import type { PGliteClass } from '../core/instance'
import { createDiskBranches } from './disk'
import { databaseHandler } from './commands'
import type { LoadDump } from './commands'
import { createBranchProvider } from './selection'

/** The engine is resolved by the host. A socket and Nitro need not resolve the same package path. */
export function createServerDatabase<E extends Extensions>(
  config: ResolvedPGliteConfig<E>,
  options: PGliteProviderHostOptions & {
    rootDir: string
    engine: () => Promise<PGliteClass>
    dumpURL?: string
    activate?: (pg: PGlite) => Promise<void>
    deactivate?: () => Promise<void>
  },
) {
  const { rootDir, engine, dumpURL, ...hooks } = options
  const store = createDiskBranches(rootDir, config.dataDir)
  const provider = createBranchProvider(store, {
    ...hooks,
    init: config.init,
    dispose: config.dispose,
    create: async (dataDir, loadDataDir) =>
      createPGlite(
        await engine(),
        dataDir || loadDataDir
          ? { ...config, dataDir: dataDir ?? config.dataDir, loadDataDir }
          : config,
      ),
  })
  const loadDump: LoadDump | undefined = dumpURL
    ? async () => {
        const tools: typeof import('@electric-sql/pglite-tools/pg_dump') = await import(dumpURL)
        return tools.pgDump
      }
    : undefined
  const run = databaseHandler(
    provider,
    async () => ({
      PGlite: await engine(),
      extensions: config.extensions,
      database: config.database,
    }),
    loadDump,
  )
  return { provider, run }
}
