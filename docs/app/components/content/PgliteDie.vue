<script setup lang="ts">
import { useMounted } from '@vueuse/core'

const mounted = useMounted()
const roll = ref<number>()
const pending = ref(false)
const failed = ref(false)

async function run() {
  pending.value = true
  failed.value = false

  try {
    const pg = await usePGlite()
    const { rows } = await pg.query<{ roll: number }>('SELECT 1 + floor(random() * 6)::int AS roll')
    roll.value = rows[0]!.roll
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <UCard class="not-prose" data-testid="browser-die">
    <div class="flex flex-wrap items-center gap-4">
      <UButton :disabled="!mounted" :loading="pending" @click="run">Roll in browser</UButton>
      <div class="flex min-h-12 items-center gap-3" role="status" aria-atomic="true">
        <span v-if="failed" class="text-sm text-error"
          >Couldn’t roll in this browser. Try again.</span
        >
        <span v-else-if="pending" class="text-sm text-muted">Rolling in PGlite…</span>
        <template v-else-if="roll">
          <span class="text-5xl leading-none text-primary" aria-hidden="true">{{
            '⚀⚁⚂⚃⚄⚅'[roll - 1]
          }}</span>
          <span>Browser rolled {{ roll }}</span>
        </template>
        <span v-else class="text-sm text-muted">Run the query on this device.</span>
      </div>
    </div>
  </UCard>
</template>
