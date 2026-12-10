import type { Extensions, PGlite } from '@electric-sql/pglite'

import type { PGliteHookContext, PGliteInstanceFor, ResolvedPGliteServerConfig } from './config'
import { toHostDataDir } from './data-dir'

/** The PGlite class, as the caller resolved it from its own dependencies. */
export type PGliteClass = Pick<typeof PGlite, 'create'>

/** Creates an instance and runs `init` on it, closing the instance when `init` throws. */
export async function createInstance(
  PGlite: PGliteClass,
  config: ResolvedPGliteServerConfig,
  context: PGliteHookContext,
): Promise<PGlite> {
  const db = await createPGlite(PGlite, config)
  try {
    await config.init?.(db, context)
  } catch (error) {
    await db.close().catch(() => {})
    throw error
  }

  return db
}

/** Creates an instance, and first the missing parents of an on-disk `dataDir`, which PGlite does not create. */
export async function createPGlite<E extends Extensions = {}>(
  PGlite: PGliteClass,
  config: ResolvedPGliteServerConfig<E>,
): Promise<PGliteInstanceFor<ResolvedPGliteServerConfig<E>>> {
  // A custom `fs` takes the place of `dataDir`.
  const directory = config.fs ? undefined : toHostDataDir(config.dataDir)
  // A runtime without `node:fs` has no disk to prepare.
  const nodeFs = directory ? await import('node:fs/promises').catch(() => undefined) : undefined
  if (directory && nodeFs) {
    const path = await import('node:path')
    await nodeFs.mkdir(path.dirname(directory), { recursive: true })
  }

  return PGlite.create(config)
}
