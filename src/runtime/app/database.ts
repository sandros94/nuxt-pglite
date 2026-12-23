import { useRuntimeConfig } from '#imports'

import { createBrowserBranches } from '../devtools/browser'
import { databaseHandler } from '../devtools/commands'
import type { Command, DatabaseHandler } from '../devtools/commands'
import { createBranchProvider } from '../devtools/selection'
import type { PGliteProvider } from '../core/holder'
import type { PGliteAppInstance } from './pglite'
import config, { browserTools } from '#pglite/app-config'
import { createInstance } from '#pglite/app-instance'

/** An open tab keeps a shared Web Lock. Closing the page also releases it, including on a crash. */
async function hold(name: string) {
  let release!: () => void
  const lifetime = new Promise<void>((resolve) => {
    release = resolve
  })
  await new Promise<void>((resolve, reject) => {
    void navigator.locks
      .request(name, { mode: 'shared' }, async () => {
        resolve()
        await lifetime
      })
      .catch(reject)
  })
  return release
}

export async function createBrowserDatabase(): Promise<{
  provider: PGliteProvider<PGliteAppInstance>
  run: DatabaseHandler
}> {
  if (!browserTools || !navigator.locks || !globalThis.BroadcastChannel) {
    throw new Error(
      'Database switching needs Web Locks and BroadcastChannel. Use localhost or HTTPS.',
    )
  }
  const { project, worker, loadDump } = browserTools
  const memory = !config.dataDir || config.dataDir.startsWith('memory://')
  const scope = `nuxt-pglite:${JSON.stringify([project, config.dataDir || 'memory://'])}`
  const channel = new BroadcastChannel(scope)
  const store = await createBrowserBranches(project, config.dataDir)
  const provider = createBranchProvider(store, {
    create: createInstance,
    init: config.init,
    dispose: config.dispose,
    runtimeConfig: () => useRuntimeConfig(),
    // Take the safety snapshot before any other tab can terminate the worker leader.
    async deactivate(id) {
      releasing = true
      notify('release')
      held?.release()
      held = undefined
      try {
        await navigator.locks.request(lock(id), { signal: AbortSignal.timeout(5000) }, () => {})
      } catch {
        throw new Error(
          'Another tab still has this database open. Close it before replacing the database.',
        )
      }
    },
  })
  const execute = databaseHandler(
    provider,
    async () => {
      const [{ PGlite }, { default: workerConfig }] = await Promise.all([
        import('@electric-sql/pglite'),
        import('#pglite/worker-config'),
      ])
      const extensions = worker
        ? workerConfig.extensions
        : { ...workerConfig.extensions, ...config.mainThreadExtensions }
      return { PGlite, extensions, database: config.database }
    },
    loadDump,
  )
  const lock = (id: string) => `${scope}:${id}`
  let held: { id: string; release: () => void } | undefined
  let leaving = false
  let releasing = false

  function notify(message: 'release' | 'reload') {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel has no targetOrigin argument
    channel.postMessage(message)
  }

  async function close() {
    try {
      await provider.close()
    } finally {
      held?.release()
      held = undefined
    }
  }

  async function reload() {
    leaving = true
    try {
      await close()
    } finally {
      window.location.reload()
    }
  }
  channel.addEventListener('message', ({ data }) => {
    if (data === 'reload') void reload()
    if (data === 'release') void close()
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      channel.close()
      void close()
    })

  async function busy(id: string) {
    if (id === 'default' && memory && !worker) return false
    const { held: locks } = await navigator.locks.query()
    return locks?.some((item) => item.name === lock(id))
  }
  // All opens and management commands share the same gate, including new tabs joining during a restore.
  async function access<T>(fn: () => Promise<T>): Promise<T> {
    return navigator.locks.request(scope, async () => {
      if (leaving) throw new Error('The database changed. Reload this tab.')
      if (held && !provider.instance) {
        held.release()
        held = undefined
      }
      if (!held && !worker) {
        const { selected } = await store.read()
        if (selected && (await busy(selected))) {
          throw new Error(
            'This database is open on the main thread in another tab. Close that tab first.',
          )
        }
      }
      try {
        return await fn()
      } finally {
        if (provider.instance && !held) {
          const { selected: id } = await store.read()
          if (id) held = { id, release: await hold(lock(id)) }
        }
      }
    })
  }

  async function run(command: Command) {
    if (command.type === 'list') return execute(command)
    return access(async () => {
      if (held) {
        const { selected } = await store.read()
        if (selected && held.id !== selected)
          throw new Error('The database changed. Reload this tab.')
      }
      if (
        (command.type === 'remove' || (command.type === 'switch' && !worker)) &&
        (await busy(command.id))
      ) {
        throw new Error('This copy is open in another tab. Close it before continuing.')
      }
      if (command.type === 'replace' && command.id === 'default' && memory) {
        throw new Error(
          'A reload clears the in-memory database. Restore as a new database instead.',
        )
      }
      const result = await execute(command)
      if (releasing || (command.type === 'switch' && !('error' in result))) {
        releasing = false
        notify('reload')
        if ('warning' in result && result.warning) window.alert(result.warning)
        if (!('error' in result)) await reload()
      }
      return result
    })
  }

  return {
    provider: {
      get instance() {
        return provider.instance
      },
      use: () => access(() => provider.use()),
      close: async () => {
        await navigator.locks.request(scope, close)
      },
    },
    run,
  }
}
