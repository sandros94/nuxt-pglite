import { lstat, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { connect, createServer, type Server, type Socket } from 'node:net'

import type { PGlite } from '@electric-sql/pglite'

import { Backend } from './backend'
import {
  readServerParameters,
  readSessionSettings,
  serveConnection,
  type Admission,
  type Connection,
  type Termination,
} from './connection'
import { routeNotifications } from './notifications'

/** Options of `createPGliteSocketServer()`. */
export interface PGliteSocketServerOptions {
  /**
   * Interface to listen on.
   * @default '127.0.0.1'
   */
  host?: string

  /**
   * Port to listen on. `0` picks a free port.
   * @default 0
   */
  port?: number

  /**
   * Directory to serve a Unix socket from, instead of `host`. The socket file
   * is `.s.PGSQL.<port>`, with port 5432 unless `port` is set, where Postgres
   * clients look when given a directory as host. The server first removes a
   * stale socket file.
   */
  path?: string

  /**
   * Maximum number of clients connected at once. The server refuses clients
   * past it with SQLSTATE 53300 (`too_many_connections`).
   * @default Infinity
   */
  maxConnections?: number

  /**
   * Milliseconds a client may stay idle inside a transaction before the server
   * disconnects it with SQLSTATE 25P03. The server rolls back its transaction,
   * and the other clients go on. `0` disables the timeout.
   * @default 0
   */
  idleInTransactionTimeout?: number

  /**
   * User name in `url`. The server does not authenticate clients.
   * @default 'postgres'
   */
  user?: string

  /**
   * Database name in `url`. Every name reaches the same database.
   * @default 'postgres'
   */
  database?: string

  /** Receives unexpected connection errors, but not a client resetting its connection. */
  logger?: (...message: unknown[]) => void
}

/** A running or stopped socket server, returned by `createPGliteSocketServer()`. */
export interface PGliteSocketServer {
  /**
   * Connection URL for clients.
   *
   * @throws {Error} Until `listen()` has resolved.
   */
  readonly url: string

  /** Address the server listens on. `undefined` while not listening. */
  readonly address: { host: string; port: number } | { path: string; port: number } | undefined

  /** Number of open client connections. */
  readonly connections: number

  /** Starts listening. Resolves with the server once clients can connect. */
  listen(): Promise<PGliteSocketServer>

  /**
   * Serves `db` from now on, behind the same URL, and ends a refusal.
   * Disconnects the clients of the previous instance and rolls back their
   * transactions. The previous instance stays open: close it yourself.
   */
  serve(db: PGlite): Promise<void>

  /**
   * Refuses every new client until `serve()`. Their handshake fails with
   * SQLSTATE 57P03 and the message `PGlite is not ready: <reason>`, plus
   * `hint` when given. Disconnects connected clients and rolls back their
   * transactions. The instance stays open: close it yourself.
   */
  refuse(reason: Error, options?: { hint?: string }): Promise<void>

  /**
   * Disconnects every client, rolling back open transactions, and stops
   * listening. Waits for the statement running on the instance. The instance
   * stays open: close it yourself.
   */
  close(): Promise<void>
}

// What Postgres reports once `max_connections` is reached.
const TOO_MANY_CLIENTS: Termination = { code: '53300', message: 'sorry, too many clients already' }

// What Postgres reports while it starts up or recovers.
const notReady = (reason: string, hint?: string): Termination => ({
  code: '57P03',
  message: `PGlite is not ready: ${reason}`,
  hint,
})

/**
 * Wildcard addresses are not a valid destination on every platform, so the
 * URL points at loopback instead.
 */
const CONNECTABLE_HOSTS: Record<string, string> = { '0.0.0.0': '127.0.0.1', '::': '::1' }

interface Listening {
  server: Server
  address: { host: string; port: number } | { path: string; port: number }
}

interface Served {
  backend: Backend
  serverParameters: Map<string, string>
  connections: Set<Connection>
  unsubscribe: () => void
}

/**
 * Creates a Postgres wire-protocol server in front of a PGlite instance, so
 * any Postgres client can connect to it through a URL. Call `listen()` to
 * start it. The server never opens or closes `db`: close it yourself after
 * `close()`.
 *
 * Clients share the instance's single session. One client runs at a time,
 * from its first query until it is idle outside a transaction, and the others
 * wait in turn. Pass `null` to refuse clients (SQLSTATE 57P03) until you call
 * `serve()`.
 *
 * @example
 * ```ts
 * import { PGlite } from '@electric-sql/pglite'
 * import { createPGliteSocketServer } from 'nuxt-pglite/socket'
 * import { Client } from 'pg'
 *
 * const db = await PGlite.create()
 * const server = await createPGliteSocketServer(db).listen()
 *
 * const client = new Client({ connectionString: server.url })
 * await client.connect()
 * await client.query('SELECT 1')
 * await client.end()
 *
 * await server.close()
 * await db.close()
 * ```
 */
export function createPGliteSocketServer(
  db: PGlite | null,
  options: PGliteSocketServerOptions = {},
): PGliteSocketServer {
  const {
    database = 'postgres',
    host = '127.0.0.1',
    idleInTransactionTimeout = 0,
    logger = () => {},
    maxConnections = Infinity,
    path,
    port = 0,
    user = 'postgres',
  } = options

  // By process id, which a CancelRequest names.
  const connections = new Map<number, Connection>()
  let admitted = 0
  let nextProcessId = 1

  // What to serve while not listening. Exactly one of them is set.
  let instance = db ?? undefined
  let refusal = db ? undefined : notReady('no instance to serve yet')

  let current: Listening | undefined
  let served: Served | undefined
  let listening: Promise<PGliteSocketServer> | undefined
  let closing: Promise<void> | undefined

  /**
   * Starting, stopping and switching run one at a time: each reads and
   * replaces what the previous one left.
   */
  let queue: Promise<unknown> = Promise.resolve()
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task)

    queue = run.catch(() => {})

    return run
  }

  const onError = (error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ECONNRESET') {
      return
    }

    logger('Unexpected connection error:', error)
  }

  const attach = async (target: PGlite): Promise<Served> => {
    const [serverParameters, sessionSettings] = await Promise.all([
      readServerParameters(target),
      readSessionSettings(target),
    ])
    const backend = new Backend(target, { idleInTransactionTimeout, sessionSettings })

    return {
      backend,
      serverParameters,
      connections: new Set(),
      unsubscribe: routeNotifications(target, backend),
    }
  }

  const detach = async ({ backend, connections: clients, unsubscribe }: Served) => {
    unsubscribe()

    /**
     * Destroy first: it releases the sessions, so the backend still cleans up
     * after them while it closes.
     */
    const socketsClosed = Array.from(clients, (connection) => connection.destroy())

    await Promise.all([backend.close(), ...socketsClosed])
  }

  /**
   * Admission happens when the startup message arrives, not on accept: a
   * socket accepted during a refusal or a switch is served if an instance is
   * by then. Until admitted it belongs to no instance, so a switch skips it.
   */
  const accept = (socket: Socket) => {
    let target: Served | undefined

    const admit = (): Admission => {
      if (!served) {
        return { refusal: refusal ?? notReady('switching instances') }
      }

      if (admitted >= maxConnections) {
        return { refusal: TOO_MANY_CLIENTS }
      }

      target = served
      target.connections.add(connection)
      admitted++

      return { backend: target.backend, serverParameters: target.serverParameters }
    }

    const processId = nextProcessId++
    const connection = serveConnection(socket, {
      admit,
      onError,
      processId,
      cancel: (canceled, secretKey) => connections.get(canceled)?.cancel(secretKey),
    })

    connections.set(processId, connection)

    socket.once('close', () => {
      connections.delete(processId)

      if (target) {
        target.connections.delete(connection)
        admitted--
      }
    })
  }

  const start = async (): Promise<PGliteSocketServer> => {
    const target = instance && (await attach(instance))

    try {
      current = await bind()
    } catch (error) {
      if (target) {
        await detach(target)
      }

      throw error
    }

    served = target

    return socketServer
  }

  const bind = async (): Promise<Listening> => {
    const server = createServer(accept)

    // Postgres clients given a directory as host connect to this file in it.
    const socketPort = port || 5432
    let socketFile: string | undefined

    if (path !== undefined) {
      socketFile = join(path, `.s.PGSQL.${String(socketPort)}`)
      await mkdir(path, { recursive: true })
      await removeStaleSocket(socketFile)
    }

    await new Promise<void>((resolve, reject) => {
      const onListening = () => {
        server.off('error', reject)
        resolve()
      }

      server.once('error', reject)

      if (socketFile === undefined) {
        server.listen(port, host, onListening)
      } else {
        server.listen(socketFile, onListening)
      }
    })

    server.on('error', (error) => logger('Unexpected server error:', error))

    const address = server.address()

    if (address === null) {
      throw new Error('The PGlite socket server stopped listening while starting.')
    }

    return {
      server,
      address:
        typeof address === 'string'
          ? { path: path ?? address, port: socketPort }
          : { host: address.address, port: address.port },
    }
  }

  const stop = async () => {
    const stopping = current
    const detaching = served

    current = undefined
    served = undefined

    if (!stopping) {
      return
    }

    const serverClosed = new Promise<void>((resolve, reject) => {
      stopping.server.close((error) => (error ? reject(error) : resolve()))
    })

    /**
     * Every socket, not only the served instance's: long-lived clients (pools,
     * LISTEN) keep the server open, and refused clients belong to no instance.
     */
    const socketsClosed = Array.from(connections.values(), (connection) => connection.destroy())

    await Promise.all([serverClosed, detaching && detach(detaching), ...socketsClosed])
  }

  const socketServer: PGliteSocketServer = {
    get url() {
      if (!current) {
        throw new Error('The PGlite socket server is not listening: await listen() first.')
      }

      const auth = encodeURIComponent(user)
      const name = encodeURIComponent(database)
      const { address } = current

      if ('path' in address) {
        return `postgres://${auth}@localhost:${String(address.port)}/${name}?host=${encodeURIComponent(address.path)}`
      }

      const target = CONNECTABLE_HOSTS[address.host] ?? address.host
      const hostname = target.includes(':') ? `[${target}]` : target

      return `postgres://${auth}@${hostname}:${String(address.port)}/${name}`
    },

    get address() {
      return current?.address
    },

    get connections() {
      return connections.size
    },

    listen() {
      if (listening) {
        return listening
      }

      /**
       * A close in progress finishes first, because starting over its teardown
       * would hand out a server about to stop.
       */
      const run: Promise<PGliteSocketServer> = (closing ?? Promise.resolve())
        .then(() => exclusive(start))
        .catch((error: unknown) => {
          // Unless a close has let go of it already, and a new start began.
          if (listening === run) {
            listening = undefined
          }

          throw error
        })

      listening = run

      return run
    },

    serve(target) {
      return exclusive(async () => {
        const previous = served

        /**
         * The server refuses clients arriving during the switch rather than
         * queueing them on a backend about to close.
         */
        served = undefined
        instance = undefined
        refusal = undefined

        if (previous) {
          await detach(previous)
        }

        if (current) {
          try {
            served = await attach(target)
          } catch (error) {
            refusal = notReady(error instanceof Error ? error.message : String(error))

            throw error
          }
        }

        instance = target
      })
    },

    refuse(reason, { hint } = {}) {
      return exclusive(async () => {
        const previous = served

        served = undefined
        instance = undefined
        refusal = notReady(reason.message, hint)

        if (previous) {
          await detach(previous)
        }
      })
    },

    close() {
      const started = listening

      /**
       * Cleared now, not once stopped: a `listen()` right after this call must
       * start over after the close, not return the server being closed.
       */
      listening = undefined

      // A close in progress covers everything but a start queued after it.
      if (closing && !started) {
        return closing
      }

      // A start in progress finishes first, so that it is torn down too.
      const run: Promise<void> = (started ?? Promise.resolve())
        .catch(() => {})
        .then(() => exclusive(stop))
        .finally(() => {
          if (closing === run) {
            closing = undefined
          }
        })

      closing = run

      return run
    },
  }

  return socketServer
}

/**
 * A socket file left by a server that did not shut down cleanly makes `listen`
 * fail with EADDRINUSE. Remove it only when nothing accepts connections on it.
 */
async function removeStaleSocket(path: string): Promise<void> {
  const stats = await lstat(path).catch(() => undefined)

  if (!stats?.isSocket()) {
    return
  }

  const stale = await new Promise<boolean>((resolve) => {
    const probe = connect(path)

    probe.once('connect', () => {
      probe.destroy()
      resolve(false)
    })
    probe.once('error', (error: NodeJS.ErrnoException) => {
      resolve(error.code === 'ECONNREFUSED')
    })
  })

  if (stale) {
    await rm(path, { force: true })
  }
}
