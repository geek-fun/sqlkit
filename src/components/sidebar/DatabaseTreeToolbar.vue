<script setup lang="ts">
import type { DbCapabilities } from './dbCapabilities'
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
import { DatabaseType, useConnectionStore } from '@/store'
import { getDbCapabilities } from './dbCapabilities'

type Props = {
  connectionId: string
  connected: boolean
  database: string
  loading?: boolean
  searchOpen: boolean
}

type ActionKind
  = | 'createScript'
    | 'newDatabase'
    | 'newSchema'
    | 'newTable'
    | 'newView'
    | 'newFunction'
    | 'newProcedure'
    | 'backupDatabase'
    | 'exportDatabase'
    | 'dropDatabase'
    | 'showErDiagram'

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'refresh'): void
  (e: 'search'): void
  (e: 'action', kind: ActionKind): void
}>()

const { t } = useI18n()
const connectionStore = useConnectionStore()

const activeConnection = computed(() => connectionStore.getConnectionById(props.connectionId))

const capabilities = computed<DbCapabilities>(() => {
  if (!activeConnection.value)
    return getDbCapabilities(DatabaseType.POSTGRESQL)
  return getDbCapabilities(activeConnection.value.type)
})

function handleAction(kind: ActionKind) {
  emit('action', kind)
}
</script>

<template>
  <div class="px-2 border-b flex shrink-0 gap-1 h-[35px] items-center">
    <span class="text-body font-medium pl-1 flex-1 truncate">{{ t('pages.queries.workspace.databases') }}</span>

    <Button v-if="connected" variant="ghost" size="icon-sm" class="shrink-0" :aria-label="t('sidebar.search')" :title="t('sidebar.search')" :aria-pressed="searchOpen" @click="emit('search')">
      <span class="i-lucide-search h-3.5 w-3.5" />
    </Button>
    <Button
      v-if="connected"
      variant="ghost"
      size="icon"
      class="shrink-0 h-7 w-7"
      :disabled="props.loading"
      :title="t('sidebar.database.refreshTooltip')"
      :aria-label="t('sidebar.database.refreshTooltip')"
      @click="emit('refresh')"
    >
      <span class="i-carbon-renew h-3.5 w-3.5" :class="{ 'animate-spin': props.loading }" />
    </Button>

    <DropdownMenu v-if="connected">
      <DropdownMenuTrigger as-child>
        <Button variant="ghost" size="icon" class="shrink-0 h-7 w-7" :title="t('sidebar.actionMenu.label')" :aria-label="t('sidebar.actionMenu.label')">
          <span class="i-carbon-overflow-menu-horizontal h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <div class="text-xs font-semibold px-2 py-1.5">
          {{ props.database || t('sidebar.actionMenu.label') }}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem :disabled="!props.database" @click="handleAction('createScript')">
          <span class="i-lucide-file-plus-2 mr-2" aria-hidden="true" /> {{ t('sidebar.actionMenu.createScript') }}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem v-if="capabilities.newDatabase" @click="handleAction('newDatabase')">
          <span class="i-carbon-data-base mr-2" /> {{ t('sidebar.actionMenu.newDatabase') }}
        </DropdownMenuItem>
        <DropdownMenuItem v-if="capabilities.newSchema" :disabled="!props.database" @click="handleAction('newSchema')">
          <span class="i-carbon-folder-open mr-2" /> {{ t('sidebar.actionMenu.newSchema') }}
        </DropdownMenuItem>
        <DropdownMenuItem :disabled="!props.database" @click="handleAction('newTable')">
          <span class="i-carbon-table mr-2" /> {{ t('sidebar.actionMenu.newTable') }}
        </DropdownMenuItem>
        <DropdownMenuItem v-if="capabilities.views" :disabled="!props.database" @click="handleAction('newView')">
          <span class="i-carbon-view mr-2" /> {{ t('sidebar.actionMenu.newView') }}
        </DropdownMenuItem>
        <DropdownMenuItem v-if="capabilities.functions" :disabled="!props.database" @click="handleAction('newFunction')">
          <span class="i-carbon-function-math mr-2" /> {{ t('sidebar.actionMenu.newFunction') }}
        </DropdownMenuItem>
        <DropdownMenuItem v-if="capabilities.procedures" :disabled="!props.database" @click="handleAction('newProcedure')">
          <span class="i-carbon-document mr-2" /> {{ t('sidebar.actionMenu.newProcedure') }}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem :disabled="!props.database" @click="handleAction('showErDiagram')">
          <span class="i-carbon-data-vis-3 mr-2" /> {{ t('sidebar.actionMenu.showErDiagram') }}
        </DropdownMenuItem>
        <DropdownMenuSeparator v-if="capabilities.backup || capabilities.export" />
        <DropdownMenuItem v-if="capabilities.backup" @click="handleAction('backupDatabase')">
          <span class="i-carbon-download mr-2" /> {{ t('sidebar.actionMenu.backupDatabase') }}
        </DropdownMenuItem>
        <DropdownMenuItem v-if="capabilities.export" @click="handleAction('exportDatabase')">
          <span class="i-carbon-export mr-2" /> {{ t('sidebar.actionMenu.exportDatabase') }}
        </DropdownMenuItem>
        <DropdownMenuSeparator v-if="capabilities.dropDatabase" />
        <DropdownMenuItem
          v-if="capabilities.dropDatabase"
          :disabled="!props.database"
          class="text-destructive-text focus:text-destructive-text"
          @click="handleAction('dropDatabase')"
        >
          <span class="i-carbon-trash-can mr-2" /> {{ t('sidebar.actionMenu.dropDatabase') }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
