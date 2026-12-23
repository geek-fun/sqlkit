<script setup lang="ts">
import { Search } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

defineProps<{ empty: boolean }>()
const connectionSearch = defineModel<string>('connectionSearch', { required: true })
const viewMode = defineModel<'grid' | 'list'>('viewMode', { required: true })
const { t } = useI18n()
</script>

<template>
  <div class="mb-4 p-6 pt-0 flex flex-wrap gap-x-4 gap-y-2 items-center justify-between">
    <h2 class="text-lg font-semibold">
      {{ t('pages.connections.saved') }}
    </h2>
    <div class="saved-actions flex flex-wrap gap-2 max-w-full items-center">
      <div class="max-w-full w-52 relative">
        <Search class="text-muted-foreground h-4 w-4 pointer-events-none left-3 top-1/2 absolute -translate-y-1/2" aria-hidden="true" />
        <Input
          v-model="connectionSearch"
          type="search"
          :placeholder="t('pages.connections.search')"
          :aria-label="t('pages.connections.search')"
          class="pl-9 bg-muted/50"
        />
      </div>
      <Button
        variant="ghost"
        size="icon"
        :aria-label="t('connectionsPage.gridView')"
        :class="{ 'bg-accent': viewMode === 'grid' }"
        :aria-pressed="viewMode === 'grid'" @click="viewMode = 'grid'"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-4 w-4">
          <rect width="7" height="7" x="3" y="3" rx="1" />
          <rect width="7" height="7" x="14" y="3" rx="1" />
          <rect width="7" height="7" x="14" y="14" rx="1" />
          <rect width="7" height="7" x="3" y="14" rx="1" />
        </svg>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        :aria-label="t('connectionsPage.listView')"
        :class="{ 'bg-accent': viewMode === 'list' }"
        :aria-pressed="viewMode === 'list'" @click="viewMode = 'list'"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-4 w-4">
          <line x1="8" x2="21" y1="6" y2="6" />
          <line x1="8" x2="21" y1="12" y2="12" />
          <line x1="8" x2="21" y1="18" y2="18" />
          <line x1="3" x2="3.01" y1="6" y2="6" />
          <line x1="3" x2="3.01" y1="12" y2="12" />
          <line x1="3" x2="3.01" y1="18" y2="18" />
        </svg>
      </Button>
    </div>
  </div>

  <p v-if="connectionSearch.trim() && empty" class="text-sm text-muted-foreground mx-6 mb-4" role="status">
    {{ t('pages.connections.empty.message', { query: connectionSearch.trim() }) }}
  </p>
</template>
