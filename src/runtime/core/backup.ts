import type { Extensions, PGlite, PGliteInterface } from '@electric-sql/pglite'

import type { PGliteClass } from './instance'

/** Only the engine and its extensions, never the active filesystem, startup data or app hooks. */
export interface Engine {
  PGlite: PGliteClass
  extensions?: Extensions
  database?: string
}

type Source = Pick<PGliteInterface, 'dumpDataDir'>
// Generated app types also reach this contract when the optional tools are absent.
type PgDump = (options: { pg: PGlite; args: string[] }) => Promise<Blob>

export type ExportOptions = { format: 'snapshot' } | (Engine & { format: 'sql'; pgDump: PgDump })

export interface Backup {
  format: 'snapshot' | 'sql'
  file: Blob
}

/** Works with a worker too. pg_dump runs DEALLOCATE ALL, so only run it on a copy. */
export async function exportBackup(source: Source, options: ExportOptions): Promise<Backup> {
  if (options.format === 'snapshot') {
    return { format: 'snapshot', file: await source.dumpDataDir('gzip') }
  }

  const { PGlite, extensions, database, pgDump } = options
  const copy = await PGlite.create({
    extensions,
    database,
    loadDataDir: await source.dumpDataDir('none'),
  })
  try {
    const file = await pgDump({ pg: copy, args: ['--no-owner', '--no-acl'] })
    return { format: 'sql', file }
  } finally {
    await copy.close()
  }
}

/** Open a trusted backup in isolation. Only a snapshot produced by this engine reaches persistent storage. */
export async function prepareRestore(
  { file, format }: Backup,
  { PGlite, extensions, database }: Engine,
): Promise<Blob> {
  if (format !== 'snapshot' && format !== 'sql') {
    throw new Error('Choose a PGlite snapshot or SQL dump.')
  }
  if (!file.size) throw new Error('The backup is empty. Choose another file.')
  const sql = format === 'sql' ? await readSQL(file) : undefined
  const copy = await PGlite.create({
    extensions,
    database,
    loadDataDir: format === 'snapshot' ? file : undefined,
  }).catch((cause: unknown) => {
    if (format !== 'snapshot') throw cause
    throw new Error(
      'Cannot open this snapshot. Use a dumpDataDir backup from the same Postgres major version or export SQL with the original engine.',
      { cause },
    )
  })
  try {
    if (sql !== undefined) {
      const results = await copy.exec(sql)
      if (!results.some(({ command }) => command)) {
        throw new Error('The backup contains no SQL statements. Choose another file.')
      }
      // pg_dump clears search_path. DISCARD also refuses a dump that left a transaction open.
      await copy.exec('DISCARD ALL')
    }
    return await copy.dumpDataDir('none')
  } finally {
    await copy.close()
  }
}

async function readSQL(file: Blob): Promise<string> {
  const bytes = await file.arrayBuffer()
  const sql = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (sql.includes('\0')) throw new Error('Choose a plain UTF-8 SQL dump, not a binary archive.')
  return sql
}
