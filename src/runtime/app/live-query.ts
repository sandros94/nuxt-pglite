// Port of the upstream implementation: https://github.com/electric-sql/pglite/blob/9aff6739389647ee55e439c7b08a970c40ac3329/packages/pglite-vue/src/hooks.ts
import type { WatchSource, DeepReadonly, ToRefs } from 'vue'
import { query as buildQuery } from '@electric-sql/pglite/template'
import type { live } from '@electric-sql/pglite/live'
import type { PGliteInterfaceExtensions, Results } from '@electric-sql/pglite'

import { watch, readonly, shallowReactive, toRefs, ref, isRef, unref, createError } from '#imports'

import { usePGlite } from './pglite'

type QueryParams = unknown[] | undefined | null
type QueryResult<T> =
  | Omit<Results<T>, 'affectedRows'>
  | { rows: undefined; fields: undefined; blob: undefined }
type LiveQueryResults<T> = ToRefs<DeepReadonly<QueryResult<T>>>
type LiveNamespace = PGliteInterfaceExtensions<{ live: typeof live }>['live']

function hasLive(pg: object): pg is { live: LiveNamespace } {
  return 'live' in pg
}

async function useLive(): Promise<LiveNamespace> {
  const pg: object = await usePGlite()
  if (!hasLive(pg)) {
    throw createError({
      statusCode: 500,
      message:
        '[nuxt-pglite] Live queries need the `live` extension in `mainThreadExtensions`: add it to `pglite.config.ts` in the app directory.',
    })
  }
  return pg.live
}

// Pass a getter through as is: wrapping it in `ref()` would freeze it.
function asSource(value: unknown): WatchSource<unknown> {
  return typeof value === 'function' ? () => value() : ref(value)
}

function useLiveQueryImpl<T = { [key: string]: unknown }>(
  query: string | WatchSource<string>,
  params?: QueryParams | WatchSource<QueryParams> | WatchSource<unknown>[],
  key?: string | WatchSource<string>,
): LiveQueryResults<T> {
  if (import.meta.server) {
    throw createError({
      statusCode: 500,
      message:
        '[nuxt-pglite] `useLiveQuery()` and `useLiveIncrementalQuery()` run in the browser only: call them in a `.client.vue` component or under `<ClientOnly>`.',
    })
  }

  const live = useLive()

  const liveUpdate = shallowReactive<
    Omit<Results<T>, 'affectedRows'> | { rows: undefined; fields: undefined; blob: undefined }
  >({
    rows: undefined,
    fields: undefined,
    blob: undefined,
  })

  const querySource = typeof query === 'string' ? ref(query) : query
  const paramsSources = !params
    ? []
    : Array.isArray(params)
      ? params.map(asSource)
      : [asSource(params)]

  const keySource = typeof key === 'string' ? ref(key) : key

  watch(
    key !== undefined
      ? [querySource, keySource, ...paramsSources]
      : [querySource, ...paramsSources],
    (_values, _previous, onCleanup) => {
      let cancelled = false
      const cb = (results: Results<T>) => {
        if (cancelled) return
        liveUpdate.rows = results.rows
        liveUpdate.fields = results.fields
        if (results.blob !== undefined) {
          liveUpdate.blob = results.blob
        }
      }

      const queryVal = isRef(querySource) ? unref(querySource) : querySource()

      const paramVals = Array.isArray(params)
        ? params.map((p) => (typeof p === 'function' ? p() : unref(p)))
        : typeof params === 'function'
          ? params()
          : unref(params)

      const keyVal = isRef(keySource) ? keySource.value : keySource?.()

      const ret = live.then((db) =>
        keyVal !== undefined
          ? db.incrementalQuery<T>(queryVal, paramVals, keyVal, cb)
          : db.query<T>(queryVal, paramVals, cb),
      )

      onCleanup(() => {
        cancelled = true
        void ret.then(
          ({ unsubscribe }) => unsubscribe(),
          () => {},
        )
      })
    },
    { immediate: true },
  )

  return toRefs(readonly(liveUpdate))
}

/**
 * Runs a live query in the browser and returns `rows`, `fields` and `blob` as
 * read-only refs. They are `undefined` until the first result arrives, then
 * update whenever the tables the query reads change.
 *
 * - Needs the `live` extension in `mainThreadExtensions`, in `pglite.config.ts` of
 *   the app directory.
 * - `query` and each parameter may be a plain value, a ref or a getter. When
 *   one of them changes, the query runs again.
 * - Unsubscribes when the calling component or effect scope is disposed.
 * - Browser only: it throws during server-side rendering. Call it in a
 *   `.client.vue` component or under `<ClientOnly>`.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * const { rows } = useLiveQuery<{ id: number; name: string }>(
 *   'SELECT id, name FROM items ORDER BY id',
 * )
 * </script>
 *
 * <template>
 *   <ul>
 *     <li v-for="item in rows" :key="item.id">{{ item.name }}</li>
 *   </ul>
 * </template>
 * ```
 *
 * @example
 * ```ts
 * const search = ref('')
 * const pattern = computed(() => `%${search.value}%`)
 *
 * const { rows } = useLiveQuery<{ id: number; name: string }>(
 *   'SELECT id, name FROM items WHERE name ILIKE $1 ORDER BY id',
 *   [pattern],
 * )
 * ```
 */
export function useLiveQuery<T = { [key: string]: unknown }>(
  query: string | WatchSource<string>,
  params?: QueryParams | WatchSource<QueryParams> | WatchSource<unknown>[],
): LiveQueryResults<T> {
  return useLiveQueryImpl<T>(query, params)
}

/**
 * Same as `useLiveQuery()`, with the query written as a tagged template.
 * Interpolated values are sent as query parameters, not concatenated. They
 * are read once: for parameters that change, call
 * `useLiveQuery(query, params)` with refs or getters.
 *
 * @example
 * ```ts
 * const minimum = 2
 * const { rows } = useLiveQuery.sql<{ name: string }>`SELECT name FROM planets WHERE moons >= ${minimum}`
 * ```
 */
useLiveQuery.sql = function <T = { [key: string]: unknown }>(
  strings: TemplateStringsArray,
  ...values: any[]
): LiveQueryResults<T> {
  const { query, params } = buildQuery(strings, ...values)
  return useLiveQueryImpl<T>(query, params)
}

/**
 * Same as `useLiveQuery()`, but diffs each new result against the previous
 * one by `key`, a column with a unique value per row. Prefer it for large
 * results that change a few rows at a time. Needs the `live` extension in
 * `mainThreadExtensions`.
 *
 * @example
 * ```ts
 * const { rows } = useLiveIncrementalQuery<{ id: number; name: string }>(
 *   'SELECT id, name FROM items ORDER BY id',
 *   [],
 *   'id',
 * )
 * ```
 */
export function useLiveIncrementalQuery<T = { [key: string]: unknown }>(
  query: string | WatchSource<string>,
  params: QueryParams | WatchSource<QueryParams> | WatchSource<unknown>[],
  key: string | WatchSource<string>,
): LiveQueryResults<T> {
  return useLiveQueryImpl<T>(query, params, key)
}
