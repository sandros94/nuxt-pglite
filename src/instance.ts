import { access, lstat, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'pathe'
import type { PGlite } from '@electric-sql/pglite'

import type { PGliteHookContext, ResolvedPGliteConfig } from './runtime/core/config'
import { createInstance } from './runtime/core/instance'
import type { PGliteClass } from './runtime/core/instance'
import { toHostDataDir } from './runtime/core/data-dir'

/** Calls `release`, deletes the data directory and creates a new instance, throwing before `release` when the directory is not safe to delete. */
export async function resetInstance(
  PGlite: PGliteClass,
  config: ResolvedPGliteConfig,
  context: PGliteHookContext,
  release: () => Promise<void>,
): Promise<PGlite> {
  await clearDatabase(config.dataDir, release)
  return createInstance(PGlite, config, context)
}

export async function clearDatabase(
  path: string | undefined,
  release: () => Promise<void>,
): Promise<void> {
  const dataDir = await removableDataDir(path)
  await release()
  if (dataDir) {
    await rm(dataDir, { recursive: true, force: true })
  }
}

/** Throws for a directory that does not look like PGlite's, so a mistyped `dataDir` never deletes unrelated files. */
async function removableDataDir(dataDir: string | undefined): Promise<string | undefined> {
  if (!dataDir || dataDir.startsWith('memory://')) {
    return undefined
  }
  const path = toHostDataDir(dataDir)
  if (!path) {
    throw new Error(
      `The database is not stored on disk (\`dataDir\`: ${dataDir}), so it cannot be reset here.`,
    )
  }
  const directory = resolve(path)
  const stats = await lstat(directory).catch(() => undefined)
  if (!stats) {
    return undefined
  }
  if (!stats.isDirectory()) {
    throw new Error(`${directory} is not a directory, so it is not reset.`)
  }
  // Every Postgres data directory has `PG_VERSION`. An empty directory is what a failed creation leaves.
  const isPGlite = await access(join(directory, 'PG_VERSION')).then(
    () => true,
    () => false,
  )
  if (!isPGlite && (await readdir(directory)).length > 0) {
    throw new Error(`${directory} does not look like a PGlite data directory, so it is not reset.`)
  }
  return directory
}
