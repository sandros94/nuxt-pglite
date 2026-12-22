import { randomBytes, randomUUID } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Backup } from '../core/backup'
import type { DatabaseHandler } from './commands'
import type { BranchAction } from './selection'

type Upload = ({ type: 'restore'; name: string } | { type: 'replace'; id: string }) & {
  format: Backup['format']
  size: number
}
type Transfer = Upload | { type: 'backup'; format: Backup['format'] }

/** Validate metadata in the process owning the database. Only identifiers and labels come from the dock. */
function parseCommand(input: unknown): BranchAction | Transfer | undefined {
  if (!input || typeof input !== 'object' || !('type' in input)) return undefined
  const { type } = input
  const id =
    'id' in input && typeof input.id === 'string' && input.id.length <= 36 ? input.id : undefined
  const name =
    'name' in input && typeof input.name === 'string' && input.name.length <= 100
      ? input.name
      : undefined
  if (type === 'list') return { type }
  if (type === 'fork' && name) return { type, name }
  if (type === 'recover' && name && id) return { type, name, id }
  if ((type === 'switch' || type === 'remove') && id) return { type, id }
  if (!('format' in input) || (input.format !== 'snapshot' && input.format !== 'sql'))
    return undefined
  const { format } = input
  if (type === 'backup') return { type, format }
  if (
    !('size' in input) ||
    typeof input.size !== 'number' ||
    !Number.isSafeInteger(input.size) ||
    input.size <= 0
  )
    return undefined
  const { size } = input
  if (type === 'restore' && name) return { type, name, format, size }
  if (type === 'replace' && id) return { type, id, format, size }
  return undefined
}

/** Only the authenticated RPC can mint a grant. It expires if the browser never starts the transfer. */
export function createDatabaseEndpoint(maxTransferBytes?: number) {
  const grants = new Map<
    string,
    { run: DatabaseHandler; action: Transfer; timer: NodeJS.Timeout }
  >()
  const limitError = {
    error: `The backup exceeds pglite.maxTransferBytes (${maxTransferBytes} bytes).`,
  }

  // A tab can outlive a switch, a same-name replacement or even a dev server restart.
  // Serialize the check with the operation, not with receipt of the RPC or upload.
  let revision = randomUUID()
  let pending: Promise<unknown> = Promise.resolve()
  const stale = {
    ok: false,
    error: 'The database selection changed. Refresh DevTools and check the active database.',
  } as const

  function exclusive<T>(task: () => Promise<T>) {
    const result = pending.then(task)
    pending = result.catch(() => {})
    return result
  }

  function selected<T extends object>(
    expected: unknown,
    task: () => Promise<T>,
    change?: 'switch' | 'replace' | 'reset',
  ) {
    return exclusive(async () => {
      if (expected !== revision) return stale
      const result = await task()
      if (change && !('error' in result)) revision = randomUUID()
      return result
    })
  }

  async function command(run: DatabaseHandler | undefined, input: unknown) {
    if (!run) return { error: 'Database management is unavailable for this configuration.' }
    const action = parseCommand(input)
    if (!action) return { error: 'Invalid database operation or empty file. Check your backup.' }
    if (action.type === 'list') {
      return exclusive(async () => {
        const state = await run(action)
        return 'selected' in state ? { ...state, revision } : state
      })
    }
    const expected = input && typeof input === 'object' && 'revision' in input && input.revision
    if (expected !== revision) return stale
    const execute: DatabaseHandler = (operation) =>
      selected(
        expected,
        () => run(operation),
        operation.type === 'switch' || operation.type === 'replace' ? operation.type : undefined,
      )
    if (!('format' in action)) return execute(action)
    if ('size' in action && maxTransferBytes !== undefined && action.size > maxTransferBytes)
      return limitError

    const token = randomBytes(32).toString('base64url')
    const key = `Bearer ${token}`
    const timer = setTimeout(() => grants.delete(key), 60_000).unref()
    grants.set(key, { run: execute, action, timer })
    return { token }
  }

  async function transfer(req: Request): Promise<Response> {
    const key = req.headers.get('authorization') ?? ''
    const grant = grants.get(key)
    if (req.method !== 'PUT' || !grant)
      return new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer' } })
    grants.delete(key)
    clearTimeout(grant.timer)

    const { run, action } = grant
    if (action.type !== 'backup') return upload(req, action, run)
    const result = await run(action)
    if (!('file' in result)) return Response.json(result)
    if (maxTransferBytes !== undefined && result.file.size > maxTransferBytes)
      return Response.json(limitError, { status: 413 })
    return new Response(result.file, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(result.file.size),
        'cache-control': 'no-store',
      },
    })
  }
  return { command, transfer, selected }
}

/** The engine needs a Blob. Spool the request to private storage instead of buffering a second copy in memory. */
async function upload(req: Request, action: Upload, run: DatabaseHandler) {
  const { size, format, ...destination } = action
  const length = req.headers.get('content-length')
  const invalid = () =>
    Response.json(
      { error: `Expected a ${size}-byte upload. Choose the backup again.` },
      { status: 400 },
    )
  if (!req.body || (length !== null && Number(length) !== size)) return invalid()

  const directory = await mkdtemp(join(tmpdir(), 'nuxt-pglite-'))
  const path = join(directory, 'backup')
  let received = 0
  async function* chunks(body: ReadableStream<Uint8Array>) {
    for await (const chunk of body) {
      received += chunk.byteLength
      if (received > size) return
      yield chunk
    }
  }
  try {
    await writeFile(path, chunks(req.body), { flag: 'wx', mode: 0o600 })
    if (received !== size) return invalid()
    const file = await openAsBlob(path)
    return Response.json(await run({ ...destination, backup: { format, file } }))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
