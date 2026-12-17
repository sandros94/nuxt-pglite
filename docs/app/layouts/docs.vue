<script setup lang="ts">
const { area } = useDocsAreas()
</script>

<template>
  <UContainer>
    <UPage>
      <template #left>
        <UPageAside>
          <UContentNavigation highlight :navigation="area?.children" />
        </UPageAside>
      </template>

      <slot />
    </UPage>
  </UContainer>
</template>
