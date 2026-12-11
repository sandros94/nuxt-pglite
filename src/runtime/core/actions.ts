import type { PGliteInterface, Results } from '@electric-sql/pglite'

/**
 * A named task to run on demand, such as seeding. `run` receives the context
 * of what holds the action: `{ pg }` for the `devtoolsActions` of a config.
 * In a Nuxt app, the PGlite tab of Nuxt DevTools and the `nuxt dev` terminal
 * picker list the actions and run them.
 *
 * The value `run` returns shows as the result, converted to JSON. A thrown
 * error shows as a failure.
 *
 * @example
 * ```ts
 * import type { PGlite } from '@electric-sql/pglite'
 * import type { PGliteAction } from 'nuxt-pglite/core'
 *
 * const seed: PGliteAction<{ pg: PGlite }> = {
 *   id: 'seed',
 *   label: 'Seed the items',
 *   description: 'Inserts three sample rows.',
 *   run: async ({ pg }) =>
 *     (await pg.query("INSERT INTO items (name) VALUES ('a'), ('b'), ('c')")).affectedRows,
 * }
 * ```
 */
export interface PGliteAction<Ctx> {
  /** Identifies the action. Must be unique among the actions listed with it. */
  id: string
  /** Name shown in the list. Falls back to `id` when empty. */
  label: string
  /** Shown next to the label. */
  description?: string
  // A method, for its bivariance: an action typed for fewer extensions fits a config with more.
  run(ctx: Ctx): unknown
}

/** An action as a list shows it, without its `run`. */
export interface PGliteActionInfo {
  id: string
  label: string
  description?: string
  /** Names the list the action belongs to, as its host labels it. */
  side: string
}

export type PGliteActionOutcome = { ok: true; result: unknown } | { ok: false; error: string }

export interface PGliteInstanceInfo {
  /** `undefined` for an in-memory database. */
  dataDir?: string
  /** Names of the configured extensions, `mainThreadExtensions` included. */
  extensions: string[]
  actions: PGliteActionInfo[]
}

export interface PGliteQueryResult {
  /** Command tag, such as `SELECT` or `INSERT`. */
  command?: string
  fields: string[]
  /** One array per row, in `fields` order, cut at the row limit. */
  rows: unknown[][]
  /** Rows returned, including those past the row limit. */
  rowCount: number
  affectedRows?: number
}

export type PGliteQueryOutcome =
  | { ok: true; results: PGliteQueryResult[] }
  | { ok: false; error: string }

/** Lists the actions `side` labels, throwing on a missing or duplicate `id`. */
export function describeActions(
  actions: readonly PGliteAction<never>[] | undefined,
  side: string,
): PGliteActionInfo[] {
  const seen = new Set<string>()
  return (actions ?? []).map(({ id, label, description }) => {
    if (typeof id !== 'string' || !id) {
      throw new Error(`[nuxt-pglite] One of the ${side} actions has no \`id\`.`)
    }
    if (seen.has(id)) {
      throw new Error(`[nuxt-pglite] Two ${side} actions share the id "${id}".`)
    }
    seen.add(id)
    const info: PGliteActionInfo = { id, label: label || id, side }
    if (description) {
      info.description = description
    }
    return info
  })
}

export function describeInstance(
  config: {
    dataDir?: string
    extensions?: object
    mainThreadExtensions?: object
    devtoolsActions?: readonly PGliteAction<never>[]
  },
  side: string,
): PGliteInstanceInfo {
  const info: PGliteInstanceInfo = {
    extensions: [
      ...Object.keys(config.extensions ?? {}),
      ...Object.keys(config.mainThreadExtensions ?? {}),
    ],
    actions: describeActions(config.devtoolsActions, side),
  }
  if (config.dataDir) {
    info.dataDir = config.dataDir
  }
  return info
}

/** Never rejects, and calls `context` only once the action is found. */
export async function runAction<Ctx>(
  actions: readonly PGliteAction<Ctx>[] | undefined,
  side: string,
  id: string,
  context: () => Ctx | Promise<Ctx>,
): Promise<PGliteActionOutcome> {
  const action = actions?.find((candidate) => candidate.id === id)
  if (!action) {
    return { ok: false, error: `No ${side} action with the id "${id}".` }
  }
  try {
    return { ok: true, result: toSerializable(await action.run(await context())) }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

/** Runs one or more statements and returns each result, keeping at most `rowLimit` rows. Never rejects. */
export async function runQuery(
  pg: () => Pick<PGliteInterface, 'exec'> | Promise<Pick<PGliteInterface, 'exec'>>,
  query: string,
  rowLimit = 500,
): Promise<PGliteQueryOutcome> {
  try {
    const results: Results[] = await (await pg()).exec(query, { rowMode: 'array' })
    return {
      ok: true,
      results: results.map((result) => {
        const summary: PGliteQueryResult = {
          fields: result.fields.map((field) => field.name),
          // `rowMode: 'array'` returns arrays, but `Results` types rows as objects.
          rows: result.rows
            .slice(0, rowLimit)
            .map((row: object) =>
              (Array.isArray(row) ? row : Object.values(row)).map((value) => toSerializable(value)),
            ),
          rowCount: result.rows.length,
        }
        if (result.command) {
          summary.command = result.command
        }
        if (result.affectedRows !== undefined) {
          summary.affectedRows = result.affectedRows
        }
        return summary
      }),
    }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

export function errorMessage(error: unknown): string {
  // Not `instanceof`: an app action's error comes from the app's realm.
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message
  }
  return String(error)
}

/** Converts any value to plain JSON data: bigints and dates become strings, maps and sets arrays. */
export function toSerializable(value: unknown, ancestors = new Set<object>()): unknown {
  switch (typeof value) {
    case 'undefined':
      return null
    case 'bigint':
      return value.toString()
    case 'function':
    case 'symbol':
      return `[${typeof value}]`
    case 'number':
      return Number.isFinite(value) ? value : String(value)
    case 'object':
      break
    default:
      return value
  }
  if (value === null) {
    return null
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return `[${value.byteLength} bytes]`
  }
  if (ancestors.has(value)) {
    return '[circular]'
  }
  ancestors.add(value)
  try {
    if (Array.isArray(value) || value instanceof Set) {
      return Array.from(value, (item: unknown) => toSerializable(item, ancestors))
    }
    if (value instanceof Map) {
      return Array.from(value, ([key, item]: [unknown, unknown]) => [
        toSerializable(key, ancestors),
        toSerializable(item, ancestors),
      ])
    }
    if (value instanceof Error) {
      return { name: value.name, message: value.message }
    }
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      if (typeof item !== 'function' && typeof item !== 'symbol') {
        result[key] = toSerializable(item, ancestors)
      }
    }
    return result
  } finally {
    ancestors.delete(value)
  }
}
