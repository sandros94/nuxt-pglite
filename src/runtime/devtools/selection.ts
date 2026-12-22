import type { PGlite } from '@electric-sql/pglite'

import { errorMessage } from '../core/actions'
import { exportBackup, prepareRestore } from '../core/backup'
import type { Backup, Engine, ExportOptions } from '../core/backup'
import { createInstanceProvider } from '../core/holder'
import type { PGliteClosable, PGliteProvider, PGliteProviderOptions } from '../core/holder'
import { requireNamedBranch } from './branches'
import type { Branch, BranchState, BranchStore } from './branches'

export type Database = PGliteClosable & Pick<PGlite, 'dumpDataDir' | 'syncToFs'>

export type BranchAction =
  | { type: 'list' }
  | { type: 'fork'; name: string }
  | { type: 'recover'; id: string; name: string }
  | { type: 'switch' | 'remove'; id: string }

interface Options<T extends Database> extends Omit<PGliteProviderOptions<T>, 'create'> {
  create: (dataDir?: string, loadDataDir?: Blob) => Promise<T>
  activate?: (pg: T) => Promise<void>
  deactivate?: (id: string) => Promise<void>
}

export type SelectionResult = BranchState & { warning?: string }

export interface BranchProvider<T extends Database> extends PGliteProvider<T> {
  manage(action: BranchAction): Promise<SelectionResult>
  backup(options: ExportOptions): Promise<Backup>
  restore(name: string, backup: Backup, engine: Engine): Promise<Branch>
  replace(id: string, backup: Backup, engine: Engine): Promise<SelectionResult>
  reset(
    clear: (path: string | undefined, release: () => Promise<void>) => Promise<void>,
  ): Promise<void>
}

function destination(state: BranchState, id: string | null) {
  if (id === null) throw new Error('Choose a database in Nuxt DevTools before using PGlite.')
  if (id === 'default') return { id, dataDir: undefined }
  return requireNamedBranch(state.branches, id)
}

/** A switch must not close an in-memory source until the destination has passed init. */
export function createBranchProvider<T extends Database>(
  store: BranchStore,
  { create, activate, deactivate, ...hooks }: Options<T>,
): BranchProvider<T> {
  let current: { id: string; provider: PGliteProvider<T> } | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let pending: Promise<T> | undefined

  function exclusive<R>(task: () => Promise<R>): Promise<R> {
    if (hooks.initScope?.active()) {
      return Promise.reject(
        new Error('Inside init(), use the `pg` it receives instead of calling use() or close().'),
      )
    }
    pending = undefined
    const run = queue.then(task)
    queue = run.catch(() => {})
    return run
  }

  async function open(
    state: BranchState,
    selection: string | null,
    remember: boolean,
    snapshot?: Blob,
  ): Promise<{ pg: T; warning?: string }> {
    const { id, dataDir } = destination(state, selection)
    const previous = current
    const original = previous?.provider.instance
    if (original && previous.id === id && !snapshot) {
      if (remember) await store.select(id)
      return { pg: original }
    }

    const provider = createInstanceProvider({ ...hooks, create: () => create(dataDir, snapshot) })
    const pg = await provider.use()
    try {
      if (snapshot) await pg.syncToFs()
      if (remember) await store.select(id)
      try {
        await activate?.(pg)
      } catch (error) {
        await Promise.all([
          original && activate?.(original),
          remember && store.select(state.selected),
        ])
        throw error
      }
    } catch (error) {
      await provider.close()
      throw error
    }

    // Activation is committed. A failed dispose cannot put the old instance back.
    current = { id, provider }
    try {
      await previous?.provider.close()
      return { pg }
    } catch (error) {
      return {
        pg,
        warning: `The new database is active. Cleanup of the previous database failed: ${errorMessage(error)}`,
      }
    }
  }

  async function use() {
    const pg = current?.provider.instance
    if (pg) return pg
    const state = await store.read()
    return (await open(state, state.selected, false)).pg
  }

  async function populate(path: string, snapshot: Blob) {
    const copy = await create(path, snapshot)
    try {
      // Closing a worker terminates it without flushing the loaded archive.
      await copy.syncToFs()
    } finally {
      await copy.close()
    }
  }

  function save(name: string, snapshot: () => Promise<Blob>) {
    return store.create(name, async (path) => populate(path, await snapshot()))
  }

  async function replace(id: string, backup: Backup, engine: Engine) {
    const state = await store.read()
    if (state.selected !== id || (current && current.id !== id)) {
      throw new Error('The selection changed. Refresh and confirm again.')
    }
    const snapshot = await prepareRestore(backup, engine)
    let released = false
    let warning: string | undefined
    const cleanup = await store.replace(id, {
      async release() {
        // An interrupted replacement must not open an empty directory on the next start.
        await store.select(null)
        try {
          await deactivate?.(id)
          await current?.provider.close()
        } catch (error) {
          // Nothing has been moved or deleted yet.
          await store.select(id)
          throw error
        }
        current = undefined
        released = true
      },
      async install(rollback) {
        const result = await open(
          released ? { ...state, selected: null } : state,
          id,
          released,
          rollback ?? snapshot,
        )
        warning = result.warning
      },
      async reopen() {
        await store.select(id)
        await open(state, id, false)
      },
      async save(path) {
        const source = await use()
        const original = await source.dumpDataDir('none')
        await populate(path, original)
        return original
      },
    })
    return { ...state, warning: cleanup?.warning ?? warning }
  }

  async function manage(action: BranchAction): Promise<SelectionResult> {
    switch (action.type) {
      case 'list':
        return store.read()
      case 'switch': {
        const state = await store.read()
        const { warning } = await open(state, action.id, true)
        return { ...state, selected: action.id, warning }
      }
      case 'remove':
        await store.remove(action.id, current?.id ?? 'default')
        break
      case 'recover':
        await store.recover(action.id, action.name)
        break
      case 'fork':
        await save(action.name, async () => (await use()).dumpDataDir('none'))
        break
    }
    return store.read()
  }

  return {
    get instance() {
      return current?.provider.instance
    },
    use() {
      if (hooks.initScope?.active()) return exclusive(use)
      if (pending) return pending
      // A switch or close queued after this call starts a new group of callers.
      const run = exclusive(use).finally(() => {
        if (pending === run) pending = undefined
      })
      pending = run
      return run
    },
    manage: (action) => exclusive(() => manage(action)),
    backup: (options) => exclusive(async () => exportBackup(await use(), options)),
    replace: (id, backup, engine) => exclusive(() => replace(id, backup, engine)),
    reset: (clear) =>
      exclusive(async () => {
        const state = await store.read()
        const { id, dataDir } = destination(state, state.selected)
        if (current && current.id !== id)
          throw new Error('The selection changed. Refresh and confirm again.')
        await clear(dataDir, async () => {
          await deactivate?.(id)
          await current?.provider.close()
          current = undefined
        })
        // A cleared directory has no PG_VERSION until the new instance starts. Use the validated destination.
        await open(state, id, false)
      }),
    restore: (name, backup, engine) =>
      exclusive(() => save(name, () => prepareRestore(backup, engine))),
    close: () =>
      exclusive(async () => {
        await current?.provider.close()
        current = undefined
      }),
  }
}
