import { directoryToURL, tryResolveModule } from '@nuxt/kit'

export type PgDumpResolution = { entry: string } | { error: string }

/** Resolve the optional SQL exporter from the app without loading it. */
export async function resolvePgDump(rootDir: string): Promise<PgDumpResolution> {
  const entry = await tryResolveModule(
    '@electric-sql/pglite-tools/pg_dump',
    directoryToURL(rootDir),
  )
  return entry
    ? { entry }
    : {
        error:
          'To export SQL, install @electric-sql/pglite-tools as a dev dependency compatible with your PGlite version.',
      }
}
