<script setup lang="ts">
import type { DatabaseType } from '@/store/connectionStore'
import { useDatabaseIcon } from '@/composables/useDatabaseIcon'

defineProps<{ connection: { name: string, type: DatabaseType }, connectionUrl: string }>()
const { getDatabaseIcon, getDatabaseColor } = useDatabaseIcon()
</script>

<template>
  <!-- Database type icon -->
  <div class="flex shrink-0 items-start justify-between">
    <div
      class="p-1.5 rounded-lg flex h-9 w-9 items-center justify-center"
      :class="getDatabaseColor(connection.type)"
    >
      <img
        :src="getDatabaseIcon(connection.type)"
        :alt="connection.type"
        class="h-full w-full object-contain"
      >
    </div>
  </div>

  <!-- Connection name -->
  <div class="min-w-0">
    <h3 class="text-base leading-tight font-semibold truncate" :title="connection.name">
      {{ connection.name }}
    </h3>
    <p class="text-body text-muted-foreground mt-1 truncate" :title="connectionUrl">
      {{ connectionUrl }}
    </p>
  </div>
</template>
