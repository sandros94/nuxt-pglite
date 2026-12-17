import type { Results } from '@electric-sql/pglite'
import { effectScope, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useLiveQuery } from '../../../src/runtime/app/live-query'

type Row = { id: number }

interface Subscription {
  params: unknown[]
  callback: (results: Results<Row>) => void
  unsubscribe: ReturnType<typeof vi.fn<() => Promise<void>>>
}

const subscriptions: Subscription[] = []

vi.mock('#imports', async () => ({
  ...(await import('vue')),
  createError: ({ message }: { message: string }) => new Error(message),
}))

vi.mock('../../../src/runtime/app/pglite', () => ({
  usePGlite: async () => ({
    live: {
      query: async (
        _query: string,
        params: unknown[],
        callback: (results: Results<Row>) => void,
      ) => {
        const subscription = {
          params,
          callback,
          unsubscribe: vi.fn<() => Promise<void>>(async () => {}),
        }
        subscriptions.push(subscription)

        return subscription
      },
    },
  }),
}))

describe('useLiveQuery', () => {
  beforeEach(() => {
    subscriptions.length = 0
  })

  it('returns the rows of each result', async () => {
    const scope = effectScope()
    const { rows } = scope.run(() => useLiveQuery<Row>('SELECT id FROM items'))!
    await settle()

    expect(rows.value).toBeUndefined()
    subscriptions[0]!.callback({ rows: [{ id: 1 }], fields: [] })
    expect(rows.value).toEqual([{ id: 1 }])

    scope.stop()
  })

  it('unsubscribes from the query a changed parameter replaces, and ignores its late results', async () => {
    const id = ref(1)
    const scope = effectScope()
    const { rows } = scope.run(() => useLiveQuery<Row>('SELECT id FROM items WHERE id = $1', [id]))!
    await settle()

    id.value = 2
    await settle()
    const [first, second] = subscriptions
    second!.callback({ rows: [{ id: 2 }], fields: [] })
    first!.callback({ rows: [{ id: 1 }], fields: [] })

    expect(subscriptions.map(({ params }) => params)).toEqual([[1], [2]])
    expect(first!.unsubscribe).toHaveBeenCalledOnce()
    expect(second!.unsubscribe).not.toHaveBeenCalled()
    expect(rows.value).toEqual([{ id: 2 }])

    scope.stop()
  })

  it('unsubscribes when its scope is disposed', async () => {
    const scope = effectScope()
    scope.run(() => useLiveQuery<Row>('SELECT id FROM items'))
    await settle()

    scope.stop()
    await settle()

    expect(subscriptions[0]!.unsubscribe).toHaveBeenCalledOnce()
  })
})

/** Waits for the watcher to run and for the subscription it starts. */
async function settle(): Promise<void> {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
}
