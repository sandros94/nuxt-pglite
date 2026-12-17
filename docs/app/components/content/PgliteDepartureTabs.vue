<script setup lang="ts">
const selected = ref('board')
const items = [
  { label: 'Board', slot: 'board' },
  { label: 'Server SQL', slot: 'server' },
  { label: 'Browser SQL', slot: 'browser' },
]
</script>

<template>
  <UTabs
    v-model="selected"
    :items="items"
    value-key="slot"
    :unmount-on-hide="false"
    class="mx-auto grid w-full min-w-0 max-w-2xl grid-cols-1 items-start"
    :ui="{
      trigger: 'justify-center px-1 sm:px-3',
      content: 'col-start-1 row-start-2 min-w-0',
    }"
  >
    <template #board>
      <slot name="board" />
      <PgliteDepartures :selected="selected === 'board'" />
    </template>
    <template #server>
      <slot name="server" />
    </template>
    <template #browser>
      <slot name="browser" />
    </template>
  </UTabs>
</template>

<style scoped>
@layer base {
  /* Override Tailwind’s [hidden] rule so all panels size the same grid row. */
  :deep(> [role='tabpanel'][hidden]) {
    display: block !important;
    visibility: hidden;
  }
}
</style>
