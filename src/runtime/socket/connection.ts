import { randomInt } from 'node:crypto'
import type { Socket } from 'node:net'

import type { PGlite } from '@electric-sql/pglite'

import type { Backend, Session } from './backend'
import {
  FrontendMessage,
  PROTOCOL_VERSION_3_0,
  ProtocolError,
  buildAuthenticationOk,
  buildBackendKeyData,
  buildErrorResponse,
  buildParameterStatus,
  buildReadyForQuery,
  concatBytes,
  readQueryText,
  readStartupPacket,
  replaceQueryText,
  rewriteSqlStatementName,
  rewriteStatementName,
  splitMessages,
} from './protocol'

/**
 * What a real server reports through ParameterStatus after authentication.
 * Clients rely on some, such as `server_version` and `integer_datetimes`.
 */
const REPORTED_PARAMETERS = [
  'server_version',
  'server_encoding',
  'client_encoding',
  'application_name',
  'is_superuser',
  'session_authorization',
  'DateStyle',
  'IntervalStyle',
  'TimeZone',
  'integer_datetimes',
  'standard_conforming_strings',
  'default_transaction_read_only',
  'in_hot_standby',
  'scram_iterations',
]

// Leaves out the settings PGlite does not expose through `pg_settings`.
export async function readServerParameters(db: PGlite): Promise<Map<string, string>> {
  const { rows } = await db.query<{ name: string; setting: string }>(
    'SELECT name, setting FROM pg_settings WHERE name = ANY($1)',
    [REPORTED_PARAMETERS],
  )

  return new Map(rows.map(({ name, setting }) => [name, setting]))
}

export interface Termination {
  code: string
  message: string
  hint?: string
}

/**
 * Session settings in-process code set before the server started (an `init`
 * hook's `SET search_path`), restored after a client's reset.
 */
export async function readSessionSettings(
  db: PGlite,
): Promise<{ name: string; setting: string }[]> {
  const { rows } = await db.query<{ name: string; setting: string }>(
    "SELECT name, setting FROM pg_settings WHERE source = 'session'",
  )

  return rows
}

export type Admission =
  | {
      backend: Backend
      /** Reported to the client through ParameterStatus during the handshake. */
      serverParameters: ReadonlyMap<string, string>

      refusal?: undefined
    }
  | {
      refusal: Termination
    }

export interface ConnectionOptions {
  /** Reported as the backend process id and used to prefix the connection's prepared statements. */
  processId: number

  onError: (error: unknown) => void

  /** Called for a CancelRequest. The caller finds the connection `processId` names. */
  cancel: (processId: number, secretKey: number) => void

  /** Called once, when the startup message arrives. */
  admit: () => Admission
}

export interface Connection {
  /** Releases the session on the backend right away, then destroys the socket. Resolves once it has closed. */
  destroy(): Promise<void>

  /** Cancels the query waiting for the backend when `secretKey` matches. Otherwise does nothing, as Postgres does. */
  cancel(secretKey: number): void
}

export function serveConnection(socket: Socket, options: ConnectionOptions): Connection {
  const { onError, processId } = options

  /**
   * Prepared statements share PGlite's single session, so each client's
   * statements get a prefix. Keep it short: Postgres keys statements on their
   * first 63 bytes.
   */
  const statementPrefix = `${String(processId)}_`

  const secretKey = randomInt(-(2 ** 31), 2 ** 31)

  let phase: 'startup' | 'ready' | 'closed' = 'startup'
  let buffer: Uint8Array = new Uint8Array(0)
  let session: Session | undefined

  const closed = new Promise<void>((resolve) => {
    socket.once('close', () => resolve())
  })

  /**
   * The connection writes responses per message: Nagle's algorithm would hold
   * each one back until the previous one is acknowledged. Postgres sets
   * TCP_NODELAY too.
   */
  socket.setNoDelay(true)

  const write = (bytes: Uint8Array) => {
    if (socket.writable) {
      socket.write(bytes)
    }
  }

  // At the client's request: the messages queued before still run.
  const close = () => {
    phase = 'closed'
    session?.release({ drain: true })
    socket.end()
  }

  /**
   * Before the socket closes, so the backend is free for the other clients
   * even if this one never reads the error.
   */
  const release = () => {
    phase = 'closed'
    session?.release()
  }

  const terminate = ({ code, hint, message }: Termination) => {
    release()

    if (socket.writable) {
      socket.end(buildErrorResponse({ code, hint, message, severity: 'FATAL' }), () =>
        socket.destroy(),
      )
    } else {
      socket.destroy()
    }
  }

  const openSession = (backend: Backend): Session =>
    backend.openSession(
      {
        onResponse: write,
        onError(error) {
          onError(error)
          // What Postgres reports when the backend dies under a client.
          terminate({ code: '57P01', message: 'terminating connection because of a backend error' })
        },
        onIdleInTransactionTimeout() {
          terminate({
            code: '25P03',
            message: 'terminating connection due to idle-in-transaction timeout',
          })
        },
        onNotification(message) {
          if (phase === 'ready') {
            write(message)
          }
        },
      },
      { statementPrefix },
    )

  const readStartup = () => {
    while (phase === 'startup') {
      const result = readStartupPacket(buffer)

      if (!result) {
        return
      }

      buffer = buffer.subarray(result.length)

      const { packet } = result

      switch (packet.kind) {
        // `N` tells the client to continue unencrypted on the same socket.
        case 'ssl-request':
        case 'gssenc-request':
          write(new Uint8Array([0x4e])) // 'N'

          break

        // A connection of its own, closed without a response, as Postgres does.
        case 'cancel-request':
          options.cancel(packet.processId, packet.secretKey)
          close()

          break

        case 'startup': {
          const admission = options.admit()

          if (admission.refusal) {
            terminate(admission.refusal)

            break
          }

          if (packet.protocolVersion !== PROTOCOL_VERSION_3_0) {
            throw new ProtocolError(
              `Unsupported frontend protocol ${String(packet.protocolVersion >> 16)}.${String(packet.protocolVersion & 0xffff)}: the server supports 3.0.`,
            )
          }

          // The socket does not validate startup parameters (user, database, options).
          session = openSession(admission.backend)
          write(
            concatBytes(
              buildAuthenticationOk(),
              ...Array.from(admission.serverParameters, ([name, value]) =>
                buildParameterStatus(name, value),
              ),
              buildBackendKeyData(processId, secretKey),
              buildReadyForQuery('I'),
            ),
          )
          phase = 'ready'

          break
        }
      }
    }
  }

  /**
   * SQL-level prepared statements share the protocol-level namespace, so they
   * get the prefix too.
   */
  const rewriteSqlStatements = (message: Uint8Array): Uint8Array => {
    const text = readQueryText(message)
    if (text === undefined) {
      return message
    }

    const sql = rewriteSqlStatementName(text, statementPrefix)

    return sql === text ? message : replaceQueryText(message, sql)
  }

  const readMessages = (active: Session) => {
    const { messages, rest } = splitMessages(buffer)
    const forwarded: Uint8Array[] = []

    buffer = rest

    for (const message of messages) {
      /**
       * Not forwarded: PGlite keeps its session alive on Terminate. What came
       * before it is queued first, so it still runs.
       */
      if (message[0] === FrontendMessage.Terminate) {
        active.send(forwarded)
        forwarded.length = 0
        close()

        break
      }

      forwarded.push(
        rewriteSqlStatements(rewriteStatementName(message, { prefix: statementPrefix })),
      )
    }

    active.send(forwarded)
  }

  socket.on('data', (chunk: Buffer) => {
    if (phase === 'closed') {
      return
    }

    buffer = buffer.length === 0 ? chunk : concatBytes(buffer, chunk)

    try {
      readStartup()

      if (phase === 'ready' && session) {
        readMessages(session)
      }
    } catch (error) {
      if (error instanceof ProtocolError) {
        terminate(error)
      } else {
        onError(error)
        socket.destroy()
      }
    }
  })

  socket.on('error', onError)

  socket.on('close', release)

  return {
    destroy() {
      release()
      socket.destroy()

      return closed
    },

    cancel(key) {
      if (phase === 'ready' && key === secretKey) {
        session?.cancel()
      }
    },
  }
}
