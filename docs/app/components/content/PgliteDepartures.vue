<script setup lang="ts">
import {
  useBroadcastChannel,
  useDocumentVisibility,
  useElementVisibility,
  useIntervalFn,
  whenever,
} from '@vueuse/core'

import { TOGGLE_PIN_SQL, WATCH_PINS_SQL } from '#shared/departures'
import { DOCS_DATABASE } from '~/utils/examples'

const { selected = true } = defineProps<{ selected?: boolean }>()
const board = useTemplateRef('board')
const inViewport = useElementVisibility(board)
const documentVisibility = useDocumentVisibility()
const visible = computed(
  () => selected && inViewport.value && documentVisibility.value === 'visible',
)
const paused = ref(false)
const active = computed(() => visible.value && !paused.value)
const time = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
})
let clockOffset = 0
const now = ref(Date.now())
const {
  data: trains,
  status,
  refresh,
} = useFetch('/api/departures', {
  server: false,
  immediate: false,
  retry: 0,
  onResponse({ response }) {
    // Date is the origin time. A shared cache reports elapsed seconds in Age.
    const date = Date.parse(response.headers.get('date') ?? '')
    const age = Number(response.headers.get('age'))
    if (Number.isFinite(date) && Number.isFinite(age)) {
      now.value = date + age * 1000
      clockOffset = now.value - Date.now()
    }
  },
})

const next = computed(() => trains.value?.[0]?.departsAt)
const countdown = computed(() => {
  const seconds = Math.max(0, Math.ceil(((next.value ?? now.value) - now.value) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})

function tick() {
  now.value = Date.now() + clockOffset
}

useIntervalFn(tick, 1000)
// Background tabs can throttle timers. Check the current time before deciding to refresh.
whenever(active, tick)
watch(
  () => active.value && (!next.value || next.value <= now.value),
  (due) => {
    if (due && status.value !== 'pending') void refresh()
  },
)

const pins = shallowRef<Set<string>>()
const departures = computed(() =>
  trains.value?.map((train) => ({ ...train, pinned: pins.value?.has(train.destination) })),
)
const saving = ref(false)
const pinError = ref<string>()
const subscription = new AbortController()
onScopeDispose(() => subscription.abort())

// Wake other open boards once. The live query handles all subsequent changes.
const { data: startedElsewhere, post } = useBroadcastChannel({ name: 'departure-pins' })
let connection: ReturnType<typeof subscribe> | undefined

function reportStorageError() {
  pins.value = undefined
  pinError.value = 'Couldn’t open your pins. Allow site storage and reload to try again.'
}

async function subscribe() {
  try {
    const pg = await usePGlite()
    if (subscription.signal.aborted) return
    await pg.live.query<{ destination: string }>({
      query: WATCH_PINS_SQL,
      signal: subscription.signal,
      callback: ({ rows }) => {
        pins.value = new Set(rows.map((row) => row.destination))
      },
    })
    if (!subscription.signal.aborted && !startedElsewhere.value) post(true)
    return pg
  } catch {
    reportStorageError()
  }
}

function openPins() {
  return (connection ??= subscribe())
}

whenever(() => visible.value && startedElsewhere.value, openPins, { once: true })
whenever(
  visible,
  async () => {
    try {
      // PGlite mounts idb:// databases under /pglite. Older browsers can’t list them.
      const databases = await indexedDB.databases?.()
      if (subscription.signal.aborted || connection) return
      if (databases && !databases.some((db) => db.name === `/pglite/${DOCS_DATABASE}`)) {
        pins.value = new Set()
        return
      }
      await openPins()
    } catch {
      reportStorageError()
    }
  },
  { once: true },
)

async function togglePin(destination: string) {
  if (!pins.value || saving.value) return
  saving.value = true
  pinError.value = undefined
  try {
    const pg = await openPins()
    if (pg) await pg.query(TOGGLE_PIN_SQL, [destination])
  } catch {
    pinError.value = 'Couldn’t save your pins in this browser. Try again.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div ref="board" class="not-prose mx-auto my-5 w-full max-w-2xl">
    <UCard>
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 font-semibold text-highlighted">
            <UIcon name="i-lucide-train-front" class="size-5 text-primary" />
            Departures
          </div>
          <UButton
            v-if="trains?.length"
            size="sm"
            color="neutral"
            variant="ghost"
            :icon="paused ? 'i-lucide-play' : 'i-lucide-pause'"
            :aria-label="paused ? 'Resume updates' : 'Pause updates'"
            :label="paused ? 'Resume' : 'Pause'"
            @click="paused = !paused"
          />
        </div>
      </template>

      <div
        v-if="status === 'error'"
        class="flex min-h-44 flex-wrap items-center justify-center gap-3"
      >
        <p role="alert">Couldn’t load the timetable.</p>
        <UButton @click="refresh()">Try again</UButton>
      </div>
      <table v-else-if="trains?.length" class="w-full text-left">
        <caption class="sr-only">
          Next three fictional trains. Pins stay in this browser.
        </caption>
        <thead class="text-xs text-muted">
          <tr>
            <th scope="col" class="pb-2 font-medium">UTC</th>
            <th scope="col" class="pb-2 font-medium">Destination</th>
            <th scope="col" class="pb-2 text-right font-medium">This browser</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-default">
          <tr v-for="train in departures" :key="train.destination">
            <td class="py-3 pe-2 font-mono tabular-nums">{{ time.format(train.departsAt) }}</td>
            <th scope="row" class="pe-2 font-medium text-highlighted">{{ train.destination }}</th>
            <td class="text-right">
              <UButton
                icon="i-lucide-pin"
                size="sm"
                :variant="train.pinned ? 'soft' : 'ghost'"
                :color="train.pinned ? 'primary' : 'neutral'"
                :aria-label="`Pin ${train.destination}`"
                :aria-pressed="train.pinned"
                :disabled="!pins || saving"
                @click="togglePin(train.destination)"
              >
                {{ train.pinned ? 'Pinned' : 'Pin' }}
              </UButton>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else role="status" class="grid min-h-44 place-items-center text-muted">
        Loading departures…
      </p>

      <p v-if="pinError" role="alert" class="mt-3 text-sm text-error">{{ pinError }}</p>

      <template v-if="trains?.length && status !== 'error'" #footer>
        <div class="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
          <span v-if="paused">Updates paused</span>
          <span v-else-if="status === 'pending'">Updating departures…</span>
          <span v-else class="tabular-nums">Next train in {{ countdown }}</span>
          <span v-if="pins || !pinError" role="status">
            <template v-if="saving">Saving pins…</template>
            <template v-else-if="pins">{{ pins.size }} pinned locally</template>
            <template v-else>Opening pins…</template>
          </span>
        </div>
      </template>
    </UCard>
  </div>
</template>
