<script setup lang="ts">
import { useMounted } from '@vueuse/core'

const props = defineProps<{ server?: boolean }>()

const mounted = useMounted()
const roll = ref<number>()
const pending = ref(false)
const failed = ref(false)

async function run() {
  pending.value = true
  failed.value = false

  try {
    if (props.server) {
      const result = await $fetch('/api/roll', { retry: 0 })
      if ('error' in result) throw new Error(result.error)
      roll.value = result.roll
    } else {
      const pg = await usePGlite()
      const { rows } = await pg.query<{ roll: number }>(ROLL_SQL)
      roll.value = rows[0]!.roll
    }
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UCard class="not-prose" :data-testid="server ? 'server-die' : 'browser-die'">
    <div class="flex items-center gap-2 font-semibold text-highlighted">
      <UIcon :name="server ? 'i-lucide-server' : 'i-lucide-monitor'" class="size-5 text-primary" />
      {{ server ? 'Nuxt server' : 'Your browser' }}
    </div>
    <p class="mt-2 text-sm text-muted">
      {{
        server
          ? 'The API shares a cached roll for one minute.'
          : 'PGlite rolls a new die here on each click.'
      }}
    </p>
    <div class="my-5 flex min-h-16 items-center gap-3" role="status" aria-atomic="true">
      <span v-if="failed" class="text-sm text-error">
        {{ server ? 'The server couldn’t fetch a roll.' : 'PGlite couldn’t roll in this browser.' }}
        Try again.
      </span>
      <span v-else-if="pending" class="text-sm text-muted">
        {{ server ? 'Fetching the roll…' : 'Rolling in PGlite…' }}
      </span>
      <template v-else-if="roll">
        <span class="text-6xl leading-none text-primary" aria-hidden="true">{{
          '⚀⚁⚂⚃⚄⚅'[roll - 1]
        }}</span>
        <span class="text-lg font-medium tabular-nums"
          >{{ server ? 'Server' : 'Browser' }} rolled {{ roll }}</span
        >
      </template>
      <span v-else class="font-mono text-sm text-muted">{{
        server ? 'GET /api/roll' : 'pg.query()'
      }}</span>
    </div>
    <UButton
      :disabled="!mounted"
      :loading="pending"
      :color="server ? 'neutral' : 'primary'"
      @click="run"
    >
      {{ server ? 'Get server roll' : 'Roll in browser' }}
    </UButton>
  </UCard>
</template>
