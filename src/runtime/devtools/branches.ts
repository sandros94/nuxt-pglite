const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export interface Branch {
  id: string
  /** A database without a readable label can be recovered, but is never opened automatically. */
  name: string | null
  dataDir: string
}

export interface BranchState {
  /** `default` uses the app's config. `null` means a selection needs repair. */
  selected: string | null
  branches: Branch[]
}

export interface Replacement {
  release: () => Promise<void>
  install: (rollback?: Blob) => Promise<void>
  reopen: () => Promise<void>
  save: (path: string) => Promise<Blob>
}

/** Each target discovers copies in its own storage, independently of the selection. */
interface BranchStorage {
  list(): Promise<string[]>
  dataDir(id: string): string
  read(key: string): Promise<string | undefined>
  write(key: string, value: string): Promise<void>
  remove(id: string): Promise<void>
  replace?(path: string | undefined, operations: Replacement): Promise<void | { warning: string }>
}

export interface BranchStore {
  read(): Promise<BranchState>
  create(name: string, populate: (dataDir: string) => Promise<void>): Promise<Branch>
  recover(id: string, name: string): Promise<Branch>
  select(id: string | null): Promise<void>
  remove(id: string, active: string): Promise<void>
  replace(id: string, operations: Replacement): Promise<void | { warning: string }>
}

/** The owner serializes changes with instance switches. Only generated IDs ever reach a storage path. */
export function createBranchStore(storage: BranchStorage): BranchStore {
  async function readValue(key: string) {
    const value = await storage.read(key)
    if (value === undefined) return undefined
    try {
      const parsed: unknown = JSON.parse(value)
      return typeof parsed === 'string' ? parsed : null
    } catch {
      return null
    }
  }

  const write = (key: string, value: string | null) => storage.write(key, JSON.stringify(value))

  async function read(): Promise<BranchState> {
    const [ids, selected] = await Promise.all([storage.list(), readValue('active')])
    const branches = await Promise.all(
      ids
        .filter((id) => ID.test(id))
        .map(async (id) => {
          const name = await readValue(id)
          return { id, name: name && validName(name) ? name : null, dataDir: storage.dataDir(id) }
        }),
    )
    if (selected === 'default' || (selected === undefined && !branches.length)) {
      return { selected: 'default', branches }
    }
    const active = branches.find((branch) => branch.id === selected && branch.name)
    return { selected: active?.id ?? null, branches }
  }

  return {
    read,
    async create(name, populate) {
      const state = await read()
      checkName(name, state.branches)
      const id = crypto.randomUUID()
      const dataDir = storage.dataDir(id)
      if (!state.branches.length && state.selected === 'default') await write('active', 'default')
      await populate(dataDir)
      await write(id, name)
      return { id, name, dataDir }
    },
    async recover(id, name) {
      const { branches } = await read()
      const branch = branches.find((item) => item.id === id && item.name === null)
      if (!branch) throw new Error('No unnamed database found. Refresh the list.')
      checkName(name, branches)
      // Repairing a label must not make a previously invalid selection take effect.
      if ((await readValue('active')) === id) await write('active', null)
      await write(id, name)
      return { ...branch, name }
    },
    async select(id) {
      if (id !== null && id !== 'default') {
        const { branches } = await read()
        requireNamedBranch(branches, id)
      }
      await write('active', id)
    },
    async replace(id, operations) {
      const state = await read()
      if (state.selected !== id)
        throw new Error('The selection changed. Refresh and confirm again.')
      if (!storage.replace) throw new Error('Restore into a new copy instead.')
      const path = id === 'default' ? undefined : requireNamedBranch(state.branches, id).dataDir
      return storage.replace(path, operations)
    },
    async remove(id, active) {
      const { selected, branches } = await read()
      if (!selected || id === selected || id === active || id === 'default') {
        throw new Error('Only inactive copies can be deleted. Switch databases first.')
      }
      requireNamedBranch(branches, id)
      await storage.remove(id)
    },
  }
}

export function requireNamedBranch(branches: Branch[], id: string): Branch {
  const branch = branches.find((item) => item.id === id && item.name)
  if (!branch) throw new Error('Choose an existing database or recover its name first.')
  return branch
}

function validName(name: string): boolean {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 100 &&
    name === name.trim() &&
    name !== 'default'
  )
}

function checkName(name: string, branches: Branch[]): void {
  if (!validName(name)) {
    throw new Error(
      'Choose a name other than default with 1 to 100 characters and no surrounding spaces.',
    )
  }
  if (branches.some((branch) => branch.name === name)) {
    throw new Error('A database already has this name. Choose another.')
  }
}
