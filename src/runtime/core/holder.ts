import { createHookContext } from './config'
import type { PGliteHooks, PGliteRuntimeConfig } from './config'

/** What a provider needs from an instance. `PGlite` and `PGliteWorker` both fit. */
export interface PGliteClosable {
  readonly closed: boolean
  close(): Promise<void>
}

/**
 * Holds one instance, created on the first `use()`. `createPGliteProvider()`
 * returns one.
 *
 * @example
 * ```ts
 * import { createPGliteProvider } from 'nuxt-pglite/core'
 *
 * const pglite = createPGliteProvider({ dataDir: 'memory://' })
 * const pg = await pglite.use()
 * if (pglite.instance) {
 *   await pglite.close()
 * }
 * ```
 */
export interface PGliteProvider<T extends PGliteClosable> {
  /**
   * Returns the instance, creating it on the first call. Concurrent calls
   * share one creation. Once the instance is closed, the next call creates a
   * new one. When creation or `init` fails, the call rejects and the next
   * one tries again.
   *
   * @throws {Error} Rejects when called from inside `init` with an
   * `initScope` set.
   */
  use(): Promise<T>

  /** The instance when it is created and open, otherwise `undefined`. Never creates it. */
  readonly instance: T | undefined

  /**
   * Runs `dispose` and closes the instance. Waits for a creation in progress
   * and closes that instance too. Does nothing without an instance. The next
   * `use()` creates a new one. Rejects when called from inside `init` with an
   * `initScope` set.
   */
  close(): Promise<void>
}

/** What `createPGliteProvider()` takes from its host, whichever way the instance is created. */
export interface PGliteProviderHostOptions {
  /**
   * Makes `use()` and `close()` reject when called from inside `init`. Without
   * it, such a call waits for `init`, which waits for the call, and never
   * resolves. See {@link PGliteInitScope}.
   */
  initScope?: PGliteInitScope
  /**
   * Returns what `init` and `dispose` receive as `runtimeConfig`. Called each
   * time a hook reads it. Without it, a hook that reads `runtimeConfig`
   * throws.
   */
  runtimeConfig?: () => PGliteRuntimeConfig
}

/**
 * Options of `createPGliteProvider()` when you create the instance yourself:
 * `create`, the `init` and `dispose` hooks, and what the host provides.
 *
 * @example
 * ```ts
 * import { PGliteWorker } from '@electric-sql/pglite/worker'
 * import { createPGliteProvider } from 'nuxt-pglite/core'
 *
 * const pglite = createPGliteProvider({
 *   create: () => PGliteWorker.create(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })),
 *   init: (pg) => pg.exec('CREATE TABLE IF NOT EXISTS items (id serial PRIMARY KEY)'),
 * })
 * ```
 */
export interface PGliteProviderOptions<T extends PGliteClosable>
  extends PGliteHooks<T>, PGliteProviderHostOptions {
  /** Creates the instance. */
  create: () => Promise<T>
}

/**
 * Tells whether code runs inside `init`. Implement it with an async-context
 * primitive such as `AsyncLocalStorage`.
 *
 * @example
 * ```ts
 * import { AsyncLocalStorage } from 'node:async_hooks'
 * import type { PGliteInitScope } from 'nuxt-pglite/core'
 *
 * const storage = new AsyncLocalStorage<true>()
 * const initScope: PGliteInitScope = {
 *   run: (fn) => storage.run(true, fn),
 *   active: () => storage.getStore() === true,
 * }
 * ```
 */
export interface PGliteInitScope {
  /** Runs `fn`, marking everything it calls as inside `init`. */
  run<R>(fn: () => Promise<R>): Promise<R>
  /** Whether the caller runs inside `run()`. */
  active(): boolean
}

export function createInstanceProvider<T extends PGliteClosable>({
  create,
  init,
  dispose,
  initScope,
  runtimeConfig,
}: PGliteProviderOptions<T>): PGliteProvider<T> {
  const context = createHookContext(runtimeConfig)
  let instance: T | undefined
  let pending: Promise<T> | undefined
  let closing: Promise<void> | undefined

  const open = async (): Promise<T> => {
    const pg = await create()
    try {
      if (init) {
        await (initScope
          ? initScope.run(() => Promise.resolve(init(pg, context)))
          : init(pg, context))
      }
    } catch (error) {
      await pg.close().catch(() => {})
      throw error
    }
    instance = pg
    return pg
  }

  /**
   * Keep synchronous until `pending` is set: a close() right after use() must
   * see the creation in flight.
   */
  const acquire = (): Promise<T> => {
    if (instance && !instance.closed) {
      return Promise.resolve(instance)
    }
    pending ??= open().finally(() => {
      pending = undefined
    })
    return pending
  }

  const use = (): Promise<T> => {
    if (initScope?.active()) {
      return Promise.reject(
        new Error(
          '[nuxt-pglite] The instance is still initialising: inside init(), use the `pg` it receives instead of calling use().',
        ),
      )
    }
    return closing ? closing.then(acquire, acquire) : acquire()
  }

  const close = async (): Promise<void> => {
    // An instance closed behind the provider's back may have a replacement on its way.
    const current = instance && !instance.closed ? instance : undefined
    const pg = current ?? (await pending?.catch(() => undefined))
    if (!pg || pg.closed) {
      instance = undefined
      return
    }
    try {
      await dispose?.(pg, context)
    } finally {
      instance = undefined
      await pg.close()
    }
  }

  return {
    get instance() {
      return instance && !instance.closed ? instance : undefined
    },
    use,
    close: () => {
      if (initScope?.active()) {
        return Promise.reject(
          new Error(
            '[nuxt-pglite] The instance is still initialising: inside init(), throw to have it closed instead of calling close().',
          ),
        )
      }

      closing ??= close().finally(() => {
        closing = undefined
      })
      return closing
    },
  }
}
