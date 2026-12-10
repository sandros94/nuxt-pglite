import { describe, expect, it, test } from 'vitest'

import {
  ProtocolError,
  buildNotificationResponse,
  buildQuery,
  buildReadyForQuery,
  buildSync,
  concatBytes,
  deallocateByPrefix,
  lastReadyForQueryStatus,
  parseListenStatement,
  readQueryText,
  readStartupPacket,
  rewriteSqlStatementName,
  rewriteStatementName,
  splitMessages,
  stripNotifications,
} from '../../../src/runtime/socket/protocol'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const int32 = (value: number) => {
  const bytes = new Uint8Array(4)

  new DataView(bytes.buffer).setInt32(0, value)

  return bytes
}

const int16 = (value: number) => {
  const bytes = new Uint8Array(2)

  new DataView(bytes.buffer).setInt16(0, value)

  return bytes
}

const cString = (value: string) => concatBytes(encoder.encode(value), new Uint8Array(1))

const message = (type: string, ...body: Uint8Array[]) => {
  const payload = concatBytes(...body)

  return concatBytes(encoder.encode(type), int32(4 + payload.length), payload)
}

const lengthOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset).getInt32(1)

const parse = (name: string, sql: string) => message('P', cString(name), cString(sql), int16(0))
const bind = (portal: string, statement: string) =>
  message('B', cString(portal), cString(statement), int16(0), int16(0), int16(0))

const packet = (code: number, ...body: Uint8Array[]) => {
  const payload = concatBytes(int32(code), ...body)

  return concatBytes(int32(4 + payload.length), payload)
}

describe('readStartupPacket', () => {
  test('detects SSL, GSSENC and cancel requests', () => {
    expect(readStartupPacket(packet(80877103))).toEqual({
      packet: { kind: 'ssl-request' },
      length: 8,
    })
    expect(readStartupPacket(packet(80877104))).toEqual({
      packet: { kind: 'gssenc-request' },
      length: 8,
    })
    expect(readStartupPacket(packet(80877102, int32(1), int32(2)))).toEqual({
      packet: { kind: 'cancel-request', processId: 1, secretKey: 2 },
      length: 16,
    })
  })

  test('rejects a cancel request that is not 16 bytes long', () => {
    expect(() => readStartupPacket(packet(80877102, int32(1)))).toThrow(/cancel request/)
  })

  test('detects a startup message and its protocol version', () => {
    const startup = packet(196608, cString('user'), cString('postgres'), new Uint8Array(1))

    expect(readStartupPacket(startup)).toEqual({
      packet: { kind: 'startup', protocolVersion: 196608 },
      length: startup.length,
    })
  })

  test('waits until the whole packet has arrived', () => {
    const startup = packet(196608, cString('user'), cString('postgres'), new Uint8Array(1))

    expect(readStartupPacket(startup.subarray(0, 3))).toBeUndefined()
    expect(readStartupPacket(startup.subarray(0, startup.length - 1))).toBeUndefined()
  })

  test('rejects invalid lengths', () => {
    expect(() => readStartupPacket(int32(4))).toThrow(ProtocolError)
    expect(() => readStartupPacket(int32(1_000_000))).toThrow(ProtocolError)
  })
})

describe('splitMessages', () => {
  test('frames messages across chunk boundaries', () => {
    const stream = concatBytes(parse('', 'SELECT 1'), bind('', ''), buildSync())
    const received: Uint8Array[] = []
    let buffer: Uint8Array = new Uint8Array(0)

    // Feed the stream in 3-byte chunks, so both the headers and the bodies are split.
    for (let offset = 0; offset < stream.length; offset += 3) {
      buffer = concatBytes(buffer, stream.subarray(offset, offset + 3))

      const { messages, rest } = splitMessages(buffer)

      received.push(...messages)
      buffer = rest
    }

    expect(buffer).toHaveLength(0)
    expect(received.map((bytes) => decoder.decode(bytes.subarray(0, 1)))).toEqual(['P', 'B', 'S'])
    expect(concatBytes(...received)).toEqual(stream)
  })

  test('keeps an incomplete trailing message as the rest', () => {
    const sync = buildSync()
    const query = buildQuery('SELECT 1')
    const { messages, rest } = splitMessages(concatBytes(sync, query.subarray(0, 7)))

    expect(messages).toEqual([sync])
    expect(rest).toEqual(query.subarray(0, 7))
  })

  test('rejects a length shorter than the length field itself', () => {
    expect(() => splitMessages(concatBytes(encoder.encode('Q'), int32(3)))).toThrow(ProtocolError)
  })

  test('rejects a length beyond the 1 GiB Postgres caps a message at', () => {
    expect(() => splitMessages(concatBytes(encoder.encode('Q'), int32(0x7fffffff)))).toThrow(
      /Invalid length/,
    )
  })
})

describe('rewriteStatementName', () => {
  const prefix = '7_'

  test('prefixes the statement name of a Parse', () => {
    const rewritten = rewriteStatementName(parse('stmt', 'SELECT $1'), { prefix })

    expect(rewritten).toEqual(parse('7_stmt', 'SELECT $1'))
    expect(lengthOf(rewritten)).toBe(rewritten.length - 1)
  })

  test('prefixes the statement name of a Bind, not the portal name', () => {
    const rewritten = rewriteStatementName(bind('portal', 'stmt'), { prefix })

    expect(rewritten).toEqual(bind('portal', '7_stmt'))
    expect(lengthOf(rewritten)).toBe(rewritten.length - 1)
  })

  test('prefixes Describe and Close of a statement', () => {
    const describeStatement = message('D', encoder.encode('S'), cString('stmt'))
    const closeStatement = message('C', encoder.encode('S'), cString('stmt'))

    expect(rewriteStatementName(describeStatement, { prefix })).toEqual(
      message('D', encoder.encode('S'), cString('7_stmt')),
    )
    expect(rewriteStatementName(closeStatement, { prefix })).toEqual(
      message('C', encoder.encode('S'), cString('7_stmt')),
    )
  })

  test('leaves Describe and Close of a portal untouched', () => {
    const describePortal = message('D', encoder.encode('P'), cString('portal'))
    const closePortal = message('C', encoder.encode('P'), cString('portal'))

    expect(rewriteStatementName(describePortal, { prefix })).toBe(describePortal)
    expect(rewriteStatementName(closePortal, { prefix })).toBe(closePortal)
  })

  test('leaves the unnamed statement untouched', () => {
    const unnamedParse = parse('', 'SELECT 1')
    const unnamedBind = bind('portal', '')

    expect(rewriteStatementName(unnamedParse, { prefix })).toBe(unnamedParse)
    expect(rewriteStatementName(unnamedBind, { prefix })).toBe(unnamedBind)
  })

  test('leaves other messages untouched', () => {
    const query = buildQuery('SELECT 1')

    expect(rewriteStatementName(query, { prefix })).toBe(query)
  })
})

describe('backend responses', () => {
  const commandComplete = message('C', cString('SELECT 1'))
  const notification = buildNotificationResponse('channel', 'payload')

  test('stripNotifications removes every NotificationResponse', () => {
    const response = concatBytes(
      notification,
      commandComplete,
      notification,
      buildReadyForQuery('I'),
    )

    expect(stripNotifications(response)).toEqual(
      concatBytes(commandComplete, buildReadyForQuery('I')),
    )
  })

  test('stripNotifications returns a response without notifications as is', () => {
    const response = concatBytes(commandComplete, buildReadyForQuery('I'))

    expect(stripNotifications(response)).toBe(response)
  })

  test('lastReadyForQueryStatus reads the status of the last ReadyForQuery', () => {
    expect(lastReadyForQueryStatus(concatBytes(commandComplete, buildReadyForQuery('T')))).toBe('T')
    expect(
      lastReadyForQueryStatus(concatBytes(buildReadyForQuery('T'), buildReadyForQuery('E'))),
    ).toBe('E')
    expect(
      lastReadyForQueryStatus(concatBytes(buildReadyForQuery('E'), buildReadyForQuery('I'))),
    ).toBe('I')
  })

  test('lastReadyForQueryStatus returns undefined without a ReadyForQuery', () => {
    expect(lastReadyForQueryStatus(message('1'))).toBeUndefined()
    expect(lastReadyForQueryStatus(new Uint8Array(0))).toBeUndefined()
  })

  test('buildNotificationResponse encodes the wire format', () => {
    expect(buildNotificationResponse('ch', 'hi', 3)).toEqual(
      message('A', int32(3), cString('ch'), cString('hi')),
    )
    expect(decoder.decode(notification.subarray(9, 16))).toBe('channel')
  })
})

describe('parseListenStatement', () => {
  it('recognises LISTEN and UNLISTEN with folded or quoted identifiers', () => {
    expect(parseListenStatement('LISTEN Updates')).toEqual({ kind: 'listen', channel: 'updates' })
    expect(parseListenStatement('  unlisten "My""Chan" ; ')).toEqual({
      kind: 'unlisten',
      channel: 'My"Chan',
    })
    expect(parseListenStatement('UNLISTEN *')).toEqual({ kind: 'unlisten', channel: '*' })
  })

  it('ignores anything else', () => {
    expect(parseListenStatement('SELECT 1')).toBeUndefined()
    expect(parseListenStatement('LISTEN a; LISTEN b')).toBeUndefined()
    expect(parseListenStatement("NOTIFY updates, 'x'")).toBeUndefined()
  })
})

describe('readQueryText', () => {
  it('reads the SQL of Query and Parse messages', () => {
    expect(readQueryText(buildQuery('LISTEN a'))).toBe('LISTEN a')
    const parseMessage = concatBytes(
      new Uint8Array([0x50, 0, 0, 0, 14]),
      new TextEncoder().encode('s1\0SELECT 1\0'),
      new Uint8Array([0, 0]),
    )
    expect(readQueryText(parseMessage)).toBe('SELECT 1')
    expect(readQueryText(buildSync())).toBeUndefined()
  })
})

describe('rewriteSqlStatementName', () => {
  it('prefixes PREPARE, EXECUTE and DEALLOCATE names', () => {
    expect(rewriteSqlStatementName('PREPARE Pick (int) AS SELECT $1', '3_')).toBe(
      'PREPARE "3_pick" (int) AS SELECT $1',
    )
    expect(rewriteSqlStatementName('execute "Pick"(1)', '3_')).toBe('execute "3_Pick"(1)')
    expect(rewriteSqlStatementName('DEALLOCATE PREPARE pick', '3_')).toBe(
      'DEALLOCATE PREPARE "3_pick"',
    )
  })

  it('limits DEALLOCATE ALL to the prefix, keeping what follows', () => {
    expect(rewriteSqlStatementName('DEALLOCATE ALL', '3_')).toBe(deallocateByPrefix('3_'))
    expect(rewriteSqlStatementName('deallocate prepare all; SELECT 1', '3_')).toBe(
      `${deallocateByPrefix('3_')}; SELECT 1`,
    )
  })

  it('leaves other statements alone', () => {
    expect(rewriteSqlStatementName('SELECT 1', '3_')).toBe('SELECT 1')
  })
})
