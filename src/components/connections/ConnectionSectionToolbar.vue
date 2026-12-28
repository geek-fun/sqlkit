<script setup lang="ts">
import { Search } from 'lucide-vue-next'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isOhos } from '@/mobile/platform'

const props = defineProps<{
  profiles?: boolean
  count: number
  active?: number
  empty: boolean
}>()
const search = defineModel<string>('search', { required: true })
const viewMode = defineModel<'grid' | 'list'>('viewMode', { required: true })
const { t } = useI18n()
const searchLabel = computed(() => t(props.profiles ? 'connectionsPage.searchSshProfiles' : 'pages.connections.search'))
</script>

<template>
  <div
    class="flex flex-wrap gap-x-4 gap-y-2 items-center justify-between"
    :class="isOhos ? 'section-toolbar' : profiles ? 'mb-2 p-6 pb-3' : 'mb-4 p-6 pt-0'"
  >
    <div class="flex flex-wrap gap-x-2 items-baseline">
      <h2 :id="profiles ? 'section-profiles' : 'section-saved'" class="font-semibold" :class="isOhos ? 'text-sm' : 'text-lg'">
        {{ t(profiles ? 'connectionsPage.sshProfilesSection' : 'pages.connections.saved') }}
      </h2>
      <template v-if="isOhos">
        <span class="text-xs text-muted-foreground tabular-nums">{{ count }}</span>
        <span v-if="active !== undefined" class="text-xs text-muted-foreground tabular-nums">
          {{ t('pages.connections.stats.activeSessions') }} {{ active }}
        </span>
      </template>
    </div>
    <div v-if="!isOhos || count || search" class="section-actions flex flex-wrap gap-2 max-w-full items-center">
      <div class="section-search max-w-full w-52 relative">
        <Search class="text-muted-foreground h-4 w-4 pointer-events-none left-3 top-1/2 absolute -translate-y-1/2" aria-hidden="true" />
        <Input
          v-model="search"
          type="search"
          :placeholder="searchLabel"
          :aria-label="searchLabel"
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

  <p v-if="search.trim() && empty" class="text-sm text-muted-foreground" :class="{ 'mx-6 mb-4': !isOhos }" role="status">
    {{ profiles ? t('connectionsPage.noMatchingSshProfiles') : t('pages.connections.empty.message', { query: search.trim() }) }}
  </p>
</template>

<style scoped>
.section-toolbar {
  margin-bottom: 10px;
  row-gap: 8px;
}

.section-toolbar .section-actions {
  gap: 4px;
}

@container connections-workspace (max-width: 740px) {
  .section-toolbar .section-actions {
    flex: 1 1 310px;
  }

  .section-search {
    flex: 1 1 140px;
  }
}
</style>
