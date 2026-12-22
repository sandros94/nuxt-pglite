/// <reference lib="dom.asynciterable" />

import { createBranchStore } from './branches'
import type { BranchStore } from './branches'

/** An explicit fork of an in-memory app persists in IndexedDB. Other copies keep the original backend. */
export async function createBrowserBranches(
  project: string,
  dataDir?: string,
): Promise<BranchStore> {
  const backend =
    ['opfs-ahp', 'memfs2opfs'].find((type) => dataDir?.startsWith(`${type}://`)) ?? 'idb'
  const identity = JSON.stringify([project, dataDir || 'memory://'])
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
  const scope = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const prefix = `nuxt-pglite-${scope}-`
  const key = (id: string) => prefix + id
  const copies = backend === 'idb' ? indexedDBCopies : opfsCopies
  return createBranchStore({
    dataDir: (id) => `${backend}://${key(id)}`,
    list: () => copies.list(prefix),
    async read(id) {
      return localStorage.getItem(key(id)) ?? undefined
    },
    async write(id, value) {
      localStorage.setItem(key(id), value)
    },
    async replace(path, { save, release, install }) {
      const target = path ?? dataDir
      const name = target?.startsWith(`${backend}://`) && target.slice(backend.length + 3)
      if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
        throw new Error(
          'Cannot safely replace this browser database. Restore as a new database instead.',
        )
      }
      // Browser stores cannot be renamed. Keep an independently discoverable copy until the new instance passes init.
      const safety = key(crypto.randomUUID())
      const original = await save(`${backend}://${safety}`)
      try {
        await release()
      } catch (error) {
        await copies.remove(safety)
        throw error
      }
      await copies.remove(name)
      try {
        await install()
      } catch (error) {
        await copies.remove(name)
        await install(original)
        await copies.remove(safety)
        throw error
      }
      return copies.remove(safety).catch(() => ({
        warning:
          'Restored the database, but could not delete the previous copy. Check recovery in DevTools.',
      }))
    },
    async remove(id) {
      await copies.remove(key(id))
      localStorage.removeItem(key(id))
    },
  })
}

// IndexedDB uses the mount path as the database name.
async function indexedDBName(name: string) {
  const { PGlite } = await import('@electric-sql/pglite')
  return `${PGlite.paths.PG_ROOT}/${name}`
}

const indexedDBCopies = {
  async list(prefix: string) {
    const path = await indexedDBName(prefix)
    return (await indexedDB.databases()).flatMap(({ name }) =>
      name?.startsWith(path) ? [name.slice(path.length)] : [],
    )
  },
  async remove(name: string) {
    const path = await indexedDBName(name)
    return new Promise<void>((resolve, reject) => {
      // A blocked request is still pending. IndexedDB resumes it when the last connection closes.
      const request = indexedDB.deleteDatabase(path)
      request.addEventListener('success', () => resolve())
      request.addEventListener('error', () => reject(request.error))
    })
  },
}

const opfsCopies = {
  async list(prefix: string) {
    const ids: string[] = []
    const root = await navigator.storage.getDirectory()
    for await (const entry of root.values()) {
      if (entry.kind === 'directory' && entry.name.startsWith(prefix)) {
        ids.push(entry.name.slice(prefix.length))
      }
    }
    return ids
  },
  async remove(name: string) {
    const root = await navigator.storage.getDirectory()
    await root.getDirectoryHandle(name)
    // Worker termination returns before the browser releases all synchronous handles, including those under data/.
    const deadline = performance.now() + 3000
    while (true) {
      try {
        await root.removeEntry(name, { recursive: true })
        return
      } catch (error) {
        if (
          !(error instanceof DOMException) ||
          error.name !== 'NoModificationAllowedError' ||
          performance.now() >= deadline
        )
          throw error
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
    }
  },
}
