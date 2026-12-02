<script setup lang="ts">
const { rows } = useLiveQuery<{ id: number; name: string }>(
  'SELECT id, name FROM items ORDER BY id',
)
const distance = ref<number>()

async function add() {
  const pg = await usePGlite()
  await pg.query('INSERT INTO items (name) VALUES ($1)', [`added ${rows.value?.length ?? 0}`])
}

onMounted(async () => {
  const pg = await usePGlite()
  const result = await pg.query<{ distance: number }>(
    `SELECT '[1,2,3]'::vector <-> '[1,2,5]'::vector AS distance`,
  )
  distance.value = result.rows[0]?.distance
})
</script>

<template>
  <main>
    <p data-testid="distance">{{ distance }}</p>
    <ul data-testid="items">
      <li v-for="item in rows" :key="item.id">{{ item.name }}</li>
    </ul>
    <button data-testid="add" @click="add">Add</button>
  </main>
</template>
