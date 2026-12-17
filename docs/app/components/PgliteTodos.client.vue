<script setup lang="ts">
interface Todo {
  id: number
  title: string
  done: boolean
}

const { rows: todos } = useLiveQuery<Todo>('SELECT id, title, done FROM todos ORDER BY id')

const title = ref('')
const error = ref<string>()
const pending = ref(false)

async function save(task: () => Promise<void>) {
  if (pending.value) return
  pending.value = true
  error.value = undefined

  try {
    await task()
  } catch {
    error.value = 'Couldn’t save your changes in this browser. Reload and try again.'
  } finally {
    pending.value = false
  }
}

function add() {
  const value = title.value.trim()
  if (!value) {
    return
  }

  return save(async () => {
    const pg = await usePGlite()
    await pg.query('INSERT INTO todos (title) VALUES ($1)', [value])
    title.value = ''
  })
}

function toggle(todo: Todo) {
  return save(async () => {
    const pg = await usePGlite()
    await pg.query('UPDATE todos SET done = NOT done WHERE id = $1', [todo.id])
  })
}

function remove(todo: Todo) {
  if (!window.confirm('Delete this task from the browser? You can’t undo this.')) return

  return save(async () => {
    const pg = await usePGlite()
    await pg.query('DELETE FROM todos WHERE id = $1', [todo.id])
  })
}

function clear() {
  if (!window.confirm('Delete every task from this browser? You can’t undo this.')) return

  return save(async () => {
    const pg = await usePGlite()
    await pg.query('DELETE FROM todos')
  })
}
</script>

<template>
  <UCard data-testid="live-demo">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <span class="flex items-center gap-2 text-sm text-muted">
          <UIcon name="i-lucide-radio" class="size-4 text-primary" />
          <span>Tasks on this device</span>
        </span>
        <UButton
          label="Clear all"
          icon="i-lucide-trash"
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="pending || !todos?.length"
          @click="clear"
        />
      </div>
    </template>

    <label for="task-title" class="mb-1 block text-sm">New task</label>
    <form class="flex gap-2" @submit.prevent="add">
      <UInput
        id="task-title"
        v-model="title"
        name="title"
        required
        pattern=".*\S.*"
        :readonly="pending"
        placeholder="Return a library book…"
        class="min-w-0 flex-1"
        data-testid="todo-input"
      />
      <UButton
        type="submit"
        icon="i-lucide-plus"
        label="Add"
        :disabled="pending"
        data-testid="todo-add"
      />
    </form>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-x"
      :description="error"
      class="mt-3"
    />

    <ul class="mt-3 divide-y divide-default" data-testid="todo-list" aria-live="polite">
      <li v-for="todo in todos" :key="todo.id" class="flex items-center gap-3 py-2">
        <UCheckbox
          :model-value="todo.done"
          :disabled="pending"
          :aria-label="`Toggle ${todo.title}`"
          @update:model-value="toggle(todo)"
        />
        <span
          class="min-w-0 flex-1 text-sm wrap-anywhere"
          :class="todo.done && 'text-muted line-through'"
        >
          {{ todo.title }}
        </span>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-label="`Delete ${todo.title}`"
          :disabled="pending"
          @click="remove(todo)"
        />
      </li>
    </ul>
    <p v-if="!todos" role="status" class="py-2 text-sm text-muted">Loading tasks…</p>
    <p v-else-if="!todos.length" class="py-2 text-sm text-muted">
      Add a task here or in another tab to see it in this list.
    </p>
  </UCard>
</template>
