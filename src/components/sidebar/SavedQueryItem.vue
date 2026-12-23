<script setup lang="ts">
import type { SavedQueryInfo, SavedQueryMetadata } from '@/datasources/fileApi'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { isMobile } from '@/mobile/platform'

type Props = {
  query: SavedQueryInfo
  metadata: SavedQueryMetadata | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'action', kind: string): void
}>()

const { t } = useI18n()

function formatDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString()
}

const createdAtText = computed(() => {
  if (!props.metadata?.createdAt)
    return null
  return formatDate(props.metadata.createdAt)
})

const modifiedAtText = computed(() => {
  if (!props.metadata?.modifiedAt)
    return null
  return formatDate(props.metadata.modifiedAt)
})

const connectionName = computed(() => {
  if (!props.metadata?.connectionName)
    return null
  return props.metadata.connectionName
})

type ActionKind = 'open' | 'rename' | 'changeConnection' | 'reveal' | 'delete'

function handleAction(kind: ActionKind) {
  emit('action', kind)
}

function handleDblClick() {
  emit('action', 'open')
}

const handleTap = (event: MouseEvent) => {
  if (isMobile && event.target instanceof Element && !event.target.closest('button, a, [role="menuitem"]'))
    handleDblClick()
}
</script>

<template>
  <div
    class="ui-pressable group px-2 py-0.5 cursor-pointer transition-colors duration-150 hover:bg-accent/30 motion-reduce:transition-none"
    @dblclick="!isMobile && handleDblClick()" @click="handleTap"
  >
    <!-- Row 1: icon + filename + menu -->
    <div class="flex gap-1.5 min-w-0 items-center">
      <span class="i-carbon-document text-muted-foreground shrink-0 h-3.5 w-3.5" />
      <span class="text-body font-medium flex-1 min-w-0 truncate" :title="query.file_name">{{ query.file_name }}</span>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button
            variant="ghost"
            size="icon"
            :aria-label="query.file_name"
            :class="isMobile ? 'saved-query-actions' : 'opacity-0'"
            class="shrink-0 h-5 w-5 transition-opacity duration-150 focus-visible:opacity-100 group-hover:opacity-100 motion-reduce:transition-none"
          >
            <span class="i-carbon-overflow-menu-horizontal h-3 w-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem @select="handleAction('open')">
            <span class="i-carbon-document mr-2" /> {{ t('sidebar.savedQueries.actions.open') }}
          </DropdownMenuItem>
          <DropdownMenuItem @select="handleAction('rename')">
            <span class="i-carbon-edit mr-2" /> {{ t('sidebar.savedQueries.actions.rename') }}
          </DropdownMenuItem>
          <DropdownMenuItem @select="handleAction('changeConnection')">
            <span class="i-carbon-data-base mr-2" /> {{ t('sidebar.savedQueries.actions.changeConnection') }}
          </DropdownMenuItem>
          <DropdownMenuItem @select="handleAction('reveal')">
            <span class="i-carbon-folder-open mr-2" /> {{ t('sidebar.savedQueries.actions.reveal') }}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem class="text-destructive-text" @select="handleAction('delete')">
            <span class="i-carbon-trash-can mr-2" /> {{ t('sidebar.savedQueries.actions.delete') }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>

    <!-- Row 2: dates + connection name, all truncated -->
    <div class="text-xs text-muted-foreground pl-[22px] flex gap-2 min-w-0 items-center">
      <span v-if="createdAtText" class="flex gap-0.5 whitespace-nowrap items-center" :title="t('sidebar.savedQueries.created')">
        <span class="i-carbon-time shrink-0 h-3 w-3" />
        <span>{{ createdAtText }}</span>
      </span>
      <span v-if="modifiedAtText && modifiedAtText !== createdAtText" class="flex gap-0.5 whitespace-nowrap items-center" :title="t('sidebar.savedQueries.modified')">
        <span class="i-carbon-edit shrink-0 h-3 w-3" />
        <span>{{ modifiedAtText }}</span>
      </span>
      <span v-if="connectionName" class="flex gap-0.5 min-w-0 truncate items-center" :title="connectionName">
        <span class="i-carbon-arrow-right shrink-0 h-2.5 w-2.5" />
        <span class="truncate">{{ connectionName }}</span>
      </span>
      <span v-else class="text-muted-foreground truncate italic">{{ t('sidebar.savedQueries.connectionNone') }}</span>
    </div>
  </div>
</template>
