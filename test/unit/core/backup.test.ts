import { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { pgDump } from '@electric-sql/pglite-tools/pg_dump'
import { describe, expect, it } from 'vitest'

import { exportBackup, prepareRestore } from '../../../src/runtime/core/backup'
import { createTestDatabase } from '../../../src/runtime/testing'

const engine = { PGlite, extensions: { citext } }

function sqlFile(sql: string) {
  return new Blob([sql], { type: 'text/plain' })
}

describe('database backups', () => {
  it.each(['snapshot', 'sql'] as const)(
    'round trips a %s without changing the source session',
    async (format) => {
      const source = await PGlite.create({ extensions: engine.extensions })
      try {
        await source.exec(`
          CREATE EXTENSION citext;
          CREATE TABLE books (id serial PRIMARY KEY, title citext UNIQUE);
          INSERT INTO books (title) VALUES ('Dune');
          PREPARE app_query AS SELECT title FROM books ORDER BY id;
        `)
        const backup = await exportBackup(source, { ...engine, format, pgDump })
        expect(backup.format).toBe(format)
        await source.exec("INSERT INTO books (title) VALUES ('Kindred')")
        expect((await source.query('EXECUTE app_query')).rows).toEqual([
          { title: 'Dune' },
          { title: 'Kindred' },
        ])

        const loadDataDir = await prepareRestore(backup, engine)
        const restored = await PGlite.create({ extensions: engine.extensions, loadDataDir })
        try {
          expect((await restored.query('SELECT * FROM books')).rows).toEqual([
            { id: 1, title: 'Dune' },
          ])
          await expect(
            restored.query("INSERT INTO books (title) VALUES ('dune')"),
          ).rejects.toMatchObject({ code: '23505' })
        } finally {
          await restored.close()
        }
      } finally {
        await source.close()
      }
    },
  )

  it('replays a saved fork after its parent closes and isolates subsequent tests', async () => {
    const parent = await createTestDatabase()
    let file: Blob
    try {
      await parent.pg.exec('CREATE TABLE books (title text)')
      const fork = await parent.fork()
      await fork.pg.exec("INSERT INTO books VALUES ('Dune')")
      file = await fork.pg.dumpDataDir('gzip')
    } finally {
      await parent.close()
    }

    const loadDataDir = await prepareRestore({ format: 'snapshot', file }, { PGlite })
    const restored = await createTestDatabase({ config: { loadDataDir } })
    try {
      const fork = await restored.fork()
      await fork.pg.exec('DELETE FROM books')
      expect((await restored.pg.query('SELECT title FROM books')).rows).toEqual([{ title: 'Dune' }])
    } finally {
      await restored.close()
    }
  })

  it('closes the isolated copy when pg_dump fails', async () => {
    const source = await PGlite.create()
    try {
      let copy: PGlite | undefined
      await expect(
        exportBackup(source, {
          PGlite,
          format: 'sql',
          pgDump: async ({ pg }) => {
            copy = pg
            throw new Error('export failed')
          },
        }),
      ).rejects.toThrow('export failed')
      expect(copy?.closed).toBe(true)
      expect(source.closed).toBe(false)
    } finally {
      await source.close()
    }
  })

  it('leaves psql-like lines inside SQL values untouched', async () => {
    const file = sqlFile(`CREATE TABLE notes (body text);
INSERT INTO notes VALUES ($body$first
\\restrict abc123
\\unrestrict abc123
last$body$);`)
    const loadDataDir = await prepareRestore({ format: 'sql', file }, engine)
    const restored = await PGlite.create({ loadDataDir })
    try {
      expect((await restored.query('SELECT body FROM notes')).rows).toEqual([
        { body: 'first\n\\restrict abc123\n\\unrestrict abc123\nlast' },
      ])
    } finally {
      await restored.close()
    }
  })

  it.each([
    ['empty', '', /empty/],
    ['comments only', '-- database dump', /no SQL statements/],
    ['binary archive', 'PGDMP\0', /plain UTF-8/],
    ['COPY input', 'CREATE TABLE books (id int); COPY books FROM stdin;\n1\n\\.\n', /syntax error/],
    ['unfinished transaction', 'BEGIN; CREATE TABLE books (title text);', /transaction block/],
    ['invalid SQL', 'CREATE TABLE books (title text); SELECT * FROM missing;', /missing/],
    [
      'psql commands',
      '--\n-- PostgreSQL database dump\n--\n\n\\restrict a\nSELECT 1;\n\\unrestrict a\n',
      /syntax error/,
    ],
  ] as const)('refuses %s before handing a snapshot to storage', async (_, sql, message) => {
    await expect(prepareRestore({ format: 'sql', file: sqlFile(sql) }, engine)).rejects.toThrow(
      message,
    )
  })

  it('refuses an unreadable snapshot rather than initializing an empty database', async () => {
    await expect(
      prepareRestore({ format: 'snapshot', file: new Blob(['not a backup']) }, engine),
    ).rejects.toThrow(/same Postgres major/)
  })
})
