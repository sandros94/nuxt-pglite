import { clearTimeout, setTimeout } from 'node:timers'

import type { PGlite } from '@electric-sql/pglite'

import {
  COPY_FROM_STDIN_REJECTION,
  FrontendMessage,
  buildErrorResponse,
  buildNotificationResponse,
  buildQuery,
  buildReadyForQuery,
  buildSync,
  concatBytes,
  deallocateByPrefix,
  hasErrorResponse,
  isCopyFromStdin,
  lastReadyForQueryStatus,
  parseListenStatement,
  quoteIdentifier,
  quoteLiteral,
  readQueryText,
  replaceQueryText,
  stripNotifications,
  type ListenStatement,
  type TransactionStatus,
} from './protocol'

// What Postgres answers a cancelled query with.
const QUERY_CANCELED = buildErrorResponse({
  code: '57014',
  message: 'canceling statement due to user request',
  severity: 'ERROR',
})

// The frontend messages answered with ReadyForQuery: each ends what a cancel aborts.
const QUERY_ENDS = new Set<number>([
  FrontendMessage.Query,
  FrontendMessage.Sync,
  FrontendMessage.FunctionCall,
])

export interface BackendOptions {
  /** Milliseconds before `onIdleInTransactionTimeout` fires. `0` disables it. */
  idleInTransactionTimeout?: number

  /** Session settings the in-process code set, restored after the clients' `RESET ALL`. */
  sessionSettings?: { name: string; setting: string }[]
}

export interface SessionHandlers {
  /** Receives each response without its NotificationResponse messages, which go to `onNotification`. */
  onResponse: (response: Uint8Array) => void

  onError: (error: unknown) => void

  /** Fires when the session idles in a transaction past the timeout. Release the session in response. */
  onIdleInTransactionTimeout: () => void

  onNotification: (message: Uint8Array) => void
}

export interface Session {
  /** Queues complete frontend messages. */
  send(messages: Uint8Array[]): void

  /**
   * Rolls back the transaction the session left open and deallocates its
   * prepared statements. With `drain`, its queued messages run first.
   */
  release(options?: { drain?: boolean }): void

  /**
   * Drops the next queued query and answers it with SQLSTATE 57014. Does
   * nothing for the owning session: PGlite cannot interrupt a running query.
   */
  cancel(): void
}

// The backend session as the clients see it: from the first client to the last.
interface SharedSession {
  /** Clients not yet released. */
  open: number

  /** Clients not yet cleaned up after. */
  remaining: number
}

interface SessionState {
  handlers: SessionHandlers
  shared: SharedSession
  messages: Uint8Array[]

  channels: Set<string>

  /** LISTEN / UNLISTEN from a pipeline, applied once it syncs without error. */
  pendingListens: ListenStatement[]
  pipelineErrored: boolean

  /** Cancelled before its pipeline's Sync: discard up to the Sync, as the backend does after an error. */
  skippingToSync?: boolean

  /** Released by the client's own Terminate: queued messages still run. */
  draining?: boolean

  /** `undefined` when the last response had no ReadyForQuery (mid-pipeline). */
  status?: TransactionStatus

  statementPrefix: string

  released?: boolean

  /** Whether an open transaction belongs to the session. */
  releasedAsOwner?: boolean
}

/**
 * One client owns PGlite's single session at a time, until a ReadyForQuery
 * reports it idle ('I'): interleaved pipelines or transactions would corrupt
 * each other. Session state (settings, temp tables, advisory locks) is shared,
 * and dropped once the last client has disconnected.
 */
export class Backend {
  #db: PGlite
  #idleInTransactionTimeout: number
  #owner?: SessionState

  // In arrival order. A `Set` makes re-queueing a waiting session a no-op.
  #waiting = new Set<SessionState>()

  #shared: SharedSession = { open: 0, remaining: 0 }

  #closed = false
  #pumping?: Promise<void>
  #running = false

  #idleTimer?: ReturnType<typeof setTimeout>

  // PGlite has one LISTEN set, so the backend routes notifications per channel here.
  #listeners = new Map<string, Set<SessionState>>()

  #sessionSettings: { name: string; setting: string }[]

  // Ends the hold on PGlite's locks while a client owns the backend.
  #endSpan?: () => void

  constructor(
    db: PGlite,
    { idleInTransactionTimeout = 0, sessionSettings = [] }: BackendOptions = {},
  ) {
    this.#db = db
    this.#idleInTransactionTimeout = idleInTransactionTimeout
    this.#sessionSettings = sessionSettings
  }

  openSession(
    handlers: SessionHandlers,
    { statementPrefix }: { statementPrefix: string },
  ): Session {
    const state: SessionState = {
      handlers,
      statementPrefix,
      shared: this.#shared,
      messages: [],
      channels: new Set(),
      pendingListens: [],
      pipelineErrored: false,
    }

    state.shared.open++
    state.shared.remaining++

    return {
      send: (messages) => {
        if (this.#closed || state.released) {
          return
        }

        let pending = messages
        if (state.skippingToSync) {
          const sync = messages.findIndex((message) => message[0] === FrontendMessage.Sync)
          if (sync === -1) {
            return
          }

          // Cancelled while waiting, so outside of a transaction.
          state.skippingToSync = false
          state.handlers.onResponse(buildReadyForQuery('I'))
          pending = messages.slice(sync + 1)
        }

        if (pending.length === 0) {
          return
        }

        state.messages.push(...pending)

        if (this.#owner === state) {
          this.#clearIdleTimer()
        } else {
          this.#waiting.add(state)
        }

        this.#kick()
      },

      /**
       * Still honoured after `close`, so that the sessions torn down with the
       * server leave no transaction or prepared statement behind.
       */
      release: ({ drain = false } = {}) => {
        if (state.released) {
          return
        }

        state.draining = drain && state.messages.length > 0
        if (!state.draining) {
          state.messages.length = 0
        }
        state.released = true
        state.releasedAsOwner = this.#owner === state

        /**
         * Later clients join a new shared session. They queue behind this
         * one's cleanup turns, so its state is dropped before they run.
         */
        if (--state.shared.open === 0) {
          this.#shared = { open: 0, remaining: 0 }
        }

        if (state.releasedAsOwner) {
          this.#clearIdleTimer()
        }

        /**
         * Every session gets a cleanup turn, because its prepared statements
         * and LISTENs live in the shared backend. The last session's turn ends
         * the shared session.
         */
        if (!state.releasedAsOwner) {
          this.#waiting.add(state)
        }

        this.#kick()
      },

      /**
       * A waiting session's queue starts with a query PGlite has not seen. The
       * owner's query is already in PGlite, or the owner idles in a
       * transaction, where Postgres ignores a cancel too.
       */
      cancel: () => {
        if (
          this.#closed ||
          state.released ||
          this.#owner === state ||
          state.messages.length === 0
        ) {
          return
        }

        const end = state.messages.findIndex((message) => QUERY_ENDS.has(message[0] ?? 0))
        const synced = end !== -1

        state.messages.splice(0, synced ? end + 1 : state.messages.length)
        state.skippingToSync = !synced
        if (state.messages.length === 0) {
          this.#waiting.delete(state)
        }

        state.handlers.onResponse(
          synced ? concatBytes(QUERY_CANCELED, buildReadyForQuery('I')) : QUERY_CANCELED,
        )
      },
    }
  }

  notify(channel: string, payload: string): void {
    const sessions = this.#listeners.get(channel)
    if (!sessions) {
      return
    }

    const message = buildNotificationResponse(channel, payload)
    for (const session of sessions) {
      session.handlers.onNotification(message)
    }
  }

  /**
   * Waits for the running message and the cleanup of released sessions, so no
   * client's transaction stays open on the instance.
   */
  async close(): Promise<void> {
    this.#closed = true
    this.#clearIdleTimer()

    /**
     * A running turn ends the hold itself, after what it still runs under the
     * locks (a cleanup's ROLLBACK). An idle owner's hold ends now.
     */
    if (!this.#running) {
      this.#releaseLocks()
    }

    for (const session of this.#waiting) {
      if (!session.released) {
        this.#waiting.delete(session)
      }
    }

    await this.#pumping
  }

  #kick(): void {
    if (this.#running) {
      return
    }

    this.#running = true
    this.#pumping = this.#pump()
  }

  async #pump(): Promise<void> {
    try {
      for (;;) {
        const owner = this.#owner ?? (await this.#takeNextWaiting())

        if (!owner) {
          return
        }

        this.#owner = owner

        // Once closed, a leaving client's queue no longer runs, only its cleanup.
        const draining = owner.draining && owner.messages.length > 0 && !this.#closed

        if (owner.released && !draining) {
          await this.#holdLocks()
          await this.#cleanUp(owner)
          this.#owner = undefined
          this.#releaseLocks()

          continue
        }

        if (this.#closed) {
          return
        }

        // Inside a transaction or pipeline, waiting for the rest.
        if (owner.messages.length === 0) {
          this.#armIdleTimer(owner)

          return
        }

        try {
          await this.#holdLocks()
          await this.#forward(owner)
        } catch (error) {
          owner.handlers.onError(error)

          /**
           * Released by its handler: run the cleanup turn now, since `#kick`
           * does nothing while this turn runs.
           */
          if (Backend.#isReleased(owner)) {
            continue
          }

          return
        }
      }
    } finally {
      this.#running = false

      // No hold on the locks outlasts a closed backend's turn.
      if (this.#closed) {
        this.#releaseLocks()
      }
    }
  }

  /**
   * Ownership starts once PGlite's locks are held, after the app's own
   * statements. Until then the session waits and its query can be cancelled.
   */
  async #takeNextWaiting(): Promise<SessionState | undefined> {
    if (this.#waiting.size === 0) {
      return undefined
    }

    await this.#holdLocks()

    const next = this.#waiting.values().next()

    if (next.done) {
      this.#releaseLocks()

      return undefined
    }

    this.#waiting.delete(next.value)

    return next.value
  }

  /**
   * Holds PGlite's transaction and query locks while a client owns the
   * backend, so the app's in-process statements and the client's never
   * interleave.
   */
  async #holdLocks(): Promise<void> {
    if (this.#endSpan) {
      return
    }

    await new Promise<void>((held) => {
      /**
       * Underscored, but part of PGlite's public base class: the locks
       * `transaction()` and `query()` take, in the same order.
       */
      // oxlint-disable-next-line no-underscore-dangle
      void this.#db._runExclusiveTransaction(() =>
        // oxlint-disable-next-line no-underscore-dangle
        this.#db._runExclusiveQuery(
          () =>
            new Promise<void>((end) => {
              this.#endSpan = end
              held()
            }),
        ),
      )
    })
  }

  #releaseLocks(): void {
    this.#endSpan?.()
    this.#endSpan = undefined
  }

  async #forward(owner: SessionState): Promise<void> {
    {
      while (!this.#closed && !Backend.#isDone(owner)) {
        let message = owner.messages.shift()

        if (!message) {
          return
        }

        const text = readQueryText(message)
        if (text !== undefined && isCopyFromStdin(text)) {
          message = replaceQueryText(message, COPY_FROM_STDIN_REJECTION)
        }
        const listen = text === undefined ? undefined : parseListenStatement(text)

        // Synced to disk once per turn, not per message.
        const response = await this.#db.execProtocolRaw(message, { syncToFs: false })

        owner.handlers.onResponse(stripNotifications(response))
        owner.status = lastReadyForQueryStatus(response)

        const errored = hasErrorResponse(response)
        if (listen) {
          if (message[0] === FrontendMessage.Query) {
            if (!errored) {
              await this.#trackListen(owner, listen)
            }
          } else {
            owner.pendingListens.push(listen)
          }
        }
        owner.pipelineErrored ||= errored
        if (owner.status !== undefined) {
          if (!owner.pipelineErrored) {
            for (const pending of owner.pendingListens) {
              await this.#trackListen(owner, pending)
            }
          }
          owner.pendingListens = []
          owner.pipelineErrored = false
        }

        /**
         * `T`, `E` and no ReadyForQuery (pipeline not synced, COPY running)
         * keep ownership. A session released meanwhile keeps it too, so
         * `#pump` runs its cleanup next.
         */
        if (owner.status === 'I' && !Backend.#isReleased(owner)) {
          await this.#db.syncToFs()
          this.#owner = undefined
          this.#releaseLocks()

          if (owner.messages.length > 0) {
            this.#waiting.add(owner)
          }

          return
        }
      }
    }
  }

  /**
   * `release` can run while a turn awaits the backend. A call stops TypeScript
   * from keeping the loop condition's narrowing across the `await`.
   */
  static #isReleased(session: SessionState): boolean {
    return session.released === true
  }

  static #isDone(session: SessionState): boolean {
    return session.released === true && !session.draining
  }

  /**
   * Like Postgres' `idle_in_transaction_session_timeout`, but also for an
   * owner stopped mid-pipeline. An armed timer keeps running: only a send or a
   * release clears it.
   */
  #armIdleTimer(owner: SessionState): void {
    if (this.#idleInTransactionTimeout <= 0 || this.#idleTimer !== undefined) {
      return
    }

    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined

      if (this.#owner === owner) {
        owner.handlers.onIdleInTransactionTimeout()
      }
    }, this.#idleInTransactionTimeout)
  }

  #clearIdleTimer(): void {
    clearTimeout(this.#idleTimer)
    this.#idleTimer = undefined
  }

  /**
   * Keeps PGlite's LISTEN set the union of every client's: one client's
   * UNLISTEN must not silence the others.
   */
  async #trackListen(
    session: SessionState,
    { kind, channel }: { kind: 'listen' | 'unlisten'; channel: string },
  ) {
    if (kind === 'listen') {
      session.channels.add(channel)
      this.#listeners.set(channel, (this.#listeners.get(channel) ?? new Set()).add(session))

      return
    }

    const dropped = channel === '*' ? [...session.channels] : [channel]
    for (const name of dropped) {
      this.#unsubscribe(session, name)
    }

    const stillListened =
      channel === '*'
        ? [...this.#listeners.keys()]
        : dropped.filter((name) => this.#listeners.has(name))
    for (const name of stillListened) {
      await this.#db.execProtocolRaw(buildQuery(`LISTEN ${quoteIdentifier(name)}`), {
        syncToFs: false,
      })
    }
  }

  #unsubscribe(session: SessionState, channel: string): void {
    session.channels.delete(channel)

    const sessions = this.#listeners.get(channel)
    sessions?.delete(session)
    if (sessions?.size === 0) {
      this.#listeners.delete(channel)
    }
  }

  async #cleanUp(session: SessionState): Promise<void> {
    const ended = --session.shared.remaining === 0
    const channels = [...session.channels]
    for (const channel of channels) {
      this.#unsubscribe(session, channel)
    }

    const raw = (message: Uint8Array) => this.#db.execProtocolRaw(message, { syncToFs: false })

    try {
      if (session.releasedAsOwner) {
        /**
         * A client gone mid-pipeline leaves the backend skipping messages
         * until a Sync. Only then does a ROLLBACK get through.
         */
        await raw(buildSync())
        if (this.#db.isInTransaction()) {
          await raw(buildQuery('ROLLBACK'))
        }
      }

      await raw(buildQuery(deallocateByPrefix(session.statementPrefix)))

      const reset = channels
        .filter((channel) => !this.#listeners.has(channel))
        .map((channel) => `UNLISTEN ${quoteIdentifier(channel)}`)

      /**
       * The shared session ended. Not DISCARD ALL: the in-process code shares
       * the session and would lose its prepared statements and LISTENs.
       */
      if (ended) {
        reset.push(
          'RESET ALL',
          ...this.#sessionSettings.map(
            ({ name, setting }) =>
              `SELECT set_config(${quoteLiteral(name)}, ${quoteLiteral(setting)}, false)`,
          ),
          'SELECT pg_advisory_unlock_all()',
          'DISCARD TEMP',
        )
      }

      if (reset.length > 0) {
        await raw(buildQuery(reset.join('; ')))
      }
      await this.#db.syncToFs()
    } catch (error) {
      session.handlers.onError(error)
    }
  }
}
