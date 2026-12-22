import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import { toHostDataDir } from '../core/data-dir'
import { createBranchStore } from './branches'
import type { BranchStore } from './branches'

export const DEVTOOLS_DIR = '.pglite-devtools'

/** Resolve runtime overrides against cwd, like PGlite. Keep project-relative identities stable across moves. */
export function createDiskBranches(rootDir: string, dataDir: string | undefined): BranchStore {
  // The app can use all of .data as its database. Replacement must never move our copies with it.
  const base = join(rootDir, DEVTOOLS_DIR)
  const configured = toHostDataDir(dataDir)
  const source = configured && resolve(configured)
  if (source && (contains(source, base) || contains(base, source))) {
    throw new Error(
      'The configured database overlaps DevTools storage. Choose a separate data directory.',
    )
  }
  const identity = source ? `file:${relative(rootDir, source)}` : dataDir || 'memory://'
  const scope = createHash('sha256').update(identity).digest('hex')
  const directory = join(base, scope)
  const location = (id: string) => join(directory, id)
  const metadata = (key: string) => join(directory, `${key}.json`)

  async function ready() {
    for (const dir of [base, directory]) {
      const stat = await lstat(dir).catch(missing)
      if (!stat) return false
      if (!stat.isDirectory()) throw new Error(`Not a DevTools storage directory: ${dir}`)
    }
    return true
  }

  async function isDatabase(id: string) {
    const path = location(id)
    return (
      (await lstat(path).catch(missing))?.isDirectory() &&
      (await lstat(join(path, 'PG_VERSION')).catch(missing))?.isFile()
    )
  }

  return createBranchStore({
    dataDir: location,
    async list() {
      if (!(await ready())) return []
      const entries = await readdir(directory, { withFileTypes: true })
      const ids = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
      const present = await Promise.all(ids.map(isDatabase))
      return ids.filter((_, index) => present[index])
    },
    async read(key) {
      if (!(await ready())) return undefined
      const file = metadata(key)
      const stat = await lstat(file).catch(missing)
      if (!stat) return undefined
      if (!stat.isFile() || stat.size > 1024) return ''
      return readFile(file, 'utf8')
    },
    async write(key, value) {
      if (!(await ready())) {
        await mkdir(base, { recursive: true, mode: 0o700 })
        await writeFile(join(base, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 }).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code !== 'EEXIST') throw error
          },
        )
        await mkdir(directory, { recursive: true, mode: 0o700 })
        await ready()
      }
      const temp = location(`.${randomUUID()}.tmp`)
      await writeFile(temp, value, { flag: 'wx', mode: 0o600 })
      await rename(temp, metadata(key))
    },
    async replace(path, { release, install, reopen }) {
      const target = path ?? source
      if (!target) return install()
      if (
        !(await lstat(target).catch(missing))?.isDirectory() ||
        !(await lstat(join(target, 'PG_VERSION')).catch(missing))?.isFile() ||
        !(await lstat(join(target, 'global', 'pg_control')).catch(missing))?.isFile()
      ) {
        throw new Error(
          'Cannot identify the PGlite directory. Open it first or restore into a new copy.',
        )
      }

      // A UUID without a label is discoverable in recovery, even if the process stops between renames.
      const previous = location(randomUUID())
      await release()
      try {
        await rename(target, previous)
      } catch (error) {
        await reopen()
        throw error
      }

      await mkdir(target, { mode: 0o700 })
      try {
        await install()
      } catch (error) {
        await rm(target, { recursive: true })
        await rename(previous, target)
        await reopen()
        throw error
      }

      return rm(previous, { recursive: true }).catch(() => ({
        warning:
          'Restored the database, but could not delete the previous copy. Check recovery in DevTools.',
      }))
    },
    async remove(id) {
      if (!(await ready()) || !(await isDatabase(id))) throw new Error('No managed database found.')
      await rm(location(id), { recursive: true })
      await rm(metadata(id), { force: true })
    },
  })
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}

function missing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error
  return undefined
}
