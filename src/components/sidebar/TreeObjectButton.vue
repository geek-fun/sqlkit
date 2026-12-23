<script setup lang="ts">
import type { Group, TreeItem } from './schemaGroups'

defineProps<{ group: Group, item: TreeItem }>()
</script>

<template>
  <button
    type="button"
    class="ui-pressable text-body py-1 pl-6 pr-2 text-left flex flex-1 gap-1.5 min-w-0 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
    :title="item.name"
  >
    <slot />
    <span
      aria-hidden="true"
      class="shrink-0 h-3.5 w-3.5"
      :class="item.object_type?.toUpperCase().includes('MATERIALIZED') ? 'i-lucide-layers text-indigo-500' : group.leaf"
    />
    <span class="truncate">{{ item.name }}</span>
    <slot name="end" />
  </button>
</template>
