<script setup lang="ts">
import type { HistoryEntry, HistoryEntryStatus } from '@/store/historyStore'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useHistoryStore } from '@/store/historyStore'

const emit = defineEmits<{ rerun: [entry: HistoryEntry], cleared: [], deleted: [] }>()
const { t } = useI18n()
const historyStore = useHistoryStore()

const searchQuery = ref('')
const statusFilter = ref<HistoryEntryStatus | 'all'>('all')

type ClearMode = 'all' | 'nonFavorites'
const clearDialogOpen = ref(false)
const clearMode = ref<ClearMode>('all')

const displayedEntries = computed(() =>
  historyStore.filteredEntries(
    searchQuery.value,
    statusFilter.value === 'all'
      ? ''
      : statusFilter.value,
  ),
)

const hasEntries = computed(() => historyStore.entries.length > 0)
const hasNonFavorites = computed(() => historyStore.entries.some(entry => !entry.isFavorite))

const clearDialogMessage = computed(() =>
  clearMode.value === 'all'
    ? t('pages.history.clearAllConfirm')
    : t('pages.history.clearNonFavoritesConfirm'),
)

function formatTimestamp(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}

function formatDuration(ms?: number): string {
  if (ms === undefined)
    return '-'
  if (ms < 1000)
    return `${ms}ms`
  return `${(ms / 1000).toFixed(2)}s`
}

function truncateSql(sql: string, maxLength = 80): string {
  const single = sql.replace(/\s+/g, ' ').trim()
  return single.length > maxLength
    ? `${single.slice(0, maxLength)}…`
    : single
}

const openClearDialog = (mode: ClearMode) => {
  if (mode === 'all'
    ? !hasEntries.value
    : !hasNonFavorites.value) {
    return
  }
  clearMode.value = mode
  clearDialogOpen.value = true
}

function confirmClear() {
  if (clearMode.value === 'all') {
    historyStore.clearAll()
  }
  else {
    historyStore.clearNonFavorites()
  }
  clearDialogOpen.value = false
  emit('cleared')
}

function handleDelete(id: string) {
  historyStore.deleteEntry(id)
  emit('deleted')
}

function handleToggleFavorite(id: string) {
  historyStore.toggleFavorite(id)
}
</script>

<template>
  <div class="h-full">
    <div class="px-6 pb-6 pt-4 flex flex-col gap-4 h-full overflow-auto">
      <!-- Filters -->
      <div class="history-filters flex gap-2 items-center">
        <Input
          v-model="searchQuery"
          class="flex-[3] min-w-0"
          :aria-label="t('pages.history.search')" :placeholder="t('pages.history.search')"
        />
        <Select v-model="statusFilter">
          <SelectTrigger class="flex-[1] min-w-0">
            <SelectValue :placeholder="t('pages.history.filterAll')" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              {{ t('pages.history.filterAll') }}
            </SelectItem>
            <SelectItem value="success">
              {{ t('pages.history.filterSuccess') }}
            </SelectItem>
            <SelectItem value="error">
              {{ t('pages.history.filterError') }}
            </SelectItem>
          </SelectContent>
        </Select>
        <TooltipProvider disable-hoverable-content>
          <div class="flex shrink-0 gap-2 items-center">
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  class="text-muted-foreground shrink-0 hover:text-foreground"
                  :class="!hasNonFavorites && 'opacity-50 cursor-not-allowed hover:bg-background hover:text-muted-foreground'"
                  :aria-label="t('pages.history.clearNonFavorites')"
                  :aria-disabled="!hasNonFavorites || undefined"
                  @click="openClearDialog('nonFavorites')"
                >
                  <span class="i-lucide-brush-cleaning h-4 w-4" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {{ t('pages.history.clearNonFavorites') }}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  class="text-destructive-text shrink-0 hover:text-destructive-text hover:border-destructive-border hover:bg-destructive/10"
                  :class="!hasEntries && 'opacity-50 cursor-not-allowed hover:bg-background hover:border-input'"
                  :aria-label="t('pages.history.clearAll')"
                  :aria-disabled="!hasEntries || undefined"
                  @click="openClearDialog('all')"
                >
                  <span class="i-lucide-trash h-4 w-4" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {{ t('pages.history.clearAll') }}
              </TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
      </div>

      <!-- Table -->
      <div class="history-table border rounded-md flex-1 overflow-auto">
        <Table class="whitespace-nowrap">
          <TableHeader>
            <TableRow>
              <TableHead class="w-8" />
              <TableHead>{{ t('pages.history.columns.sql') }}</TableHead>
              <TableHead class="w-36">
                {{ t('pages.history.columns.connection') }}
              </TableHead>
              <TableHead class="w-32">
                {{ t('pages.history.columns.database') }}
              </TableHead>
              <TableHead class="w-24">
                {{ t('pages.history.columns.status') }}
              </TableHead>
              <TableHead class="w-44">
                {{ t('pages.history.columns.time') }}
              </TableHead>
              <TableHead class="w-24">
                {{ t('pages.history.columns.executionTime') }}
              </TableHead>
              <TableHead class="history-actions text-right w-28">
                {{ t('pages.history.columns.actions') }}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <template v-if="displayedEntries.length > 0">
              <TableRow
                v-for="entry in displayedEntries" :key="entry.id"
                class="history-entry"
                :class="entry.isFavorite ? 'bg-yellow-50 dark:bg-yellow-900/10' : ''"
              >
                <!-- Favorite toggle -->
                <TableCell class="history-pin px-2">
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <button
                          class="rounded flex h-6 w-6 cursor-pointer transition-colors items-center justify-center hover:text-yellow-500"
                          :class="entry.isFavorite ? 'text-yellow-500' : 'text-muted-foreground'"
                          :aria-label="t(entry.isFavorite ? 'pages.history.actions.unfavorite' : 'pages.history.actions.favorite')" @click="handleToggleFavorite(entry.id)"
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            :fill="entry.isFavorite ? 'currentColor' : 'none'"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          >
                            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                          </svg>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {{ entry.isFavorite ? t('pages.history.actions.unfavorite') : t('pages.history.actions.favorite') }}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </TableCell>

                <!-- SQL -->
                <TableCell class="history-sql text-xs font-mono">
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <span class="block cursor-default truncate">{{ truncateSql(entry.sql) }}</span>
                      </TooltipTrigger>
                      <TooltipContent class="text-xs font-mono max-w-lg whitespace-pre-wrap break-all">
                        {{ entry.sql }}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </TableCell>

                <!-- Connection -->
                <TableCell class="history-connection text-sm max-w-[9rem] truncate" :title="entry.connectionName">
                  {{ entry.connectionName }}
                </TableCell>

                <!-- Database -->
                <TableCell class="history-database text-sm max-w-[8rem] truncate" :title="entry.database ?? undefined">
                  {{ entry.database ?? '-' }}
                </TableCell>

                <!-- Status -->
                <TableCell class="history-status">
                  <Badge :variant="entry.status === 'success' ? 'success' : 'destructive'">
                    {{ t(`pages.history.status.${entry.status}`) }}
                  </Badge>
                </TableCell>

                <!-- Timestamp -->
                <TableCell class="history-time text-xs text-muted-foreground whitespace-nowrap">
                  {{ formatTimestamp(entry.timestamp) }}
                </TableCell>

                <!-- Duration -->
                <TableCell class="history-duration text-xs text-muted-foreground">
                  {{ formatDuration(entry.executionTime) }}
                </TableCell>

                <!-- Actions -->
                <TableCell class="history-actions text-right">
                  <div class="flex gap-1 justify-end">
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger as-child>
                          <Button
                            variant="ghost"
                            size="icon"
                            class="h-7 w-7"
                            :aria-label="t('pages.history.actions.rerun')" @click="emit('rerun', entry)"
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <polygon points="5 3 19 12 5 21 5 3" />
                            </svg>
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{{ t('pages.history.actions.rerun') }}</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>

                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger as-child>
                          <Button
                            variant="ghost"
                            size="icon"
                            class="text-destructive-text h-7 w-7 hover:text-destructive-text"
                            :aria-label="t('pages.history.actions.delete')" @click="handleDelete(entry.id)"
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <polyline points="3 6 5 6 21 6" />
                              <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
                              <path d="M10 11v6" />
                              <path d="M14 11v6" />
                              <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
                            </svg>
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{{ t('pages.history.actions.delete') }}</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </div>
                </TableCell>
              </TableRow>
            </template>
            <template v-else>
              <TableRow>
                <TableCell colspan="8" class="text-muted-foreground py-8 text-center">
                  {{ t('pages.history.empty') }}
                </TableCell>
              </TableRow>
            </template>
          </TableBody>
        </Table>
      </div>
    </div>

    <!-- Clear Confirmation Dialog -->
    <AlertDialog v-model:open="clearDialogOpen">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {{ clearMode === 'all' ? t('pages.history.clearAll') : t('pages.history.clearNonFavorites') }}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {{ clearDialogMessage }}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{{ t('common.buttons.cancel') }}</AlertDialogCancel>
          <AlertDialogAction
            @click="confirmClear"
          >
            {{ clearMode === 'all' ? t('pages.history.clearAll') : t('pages.history.clearNonFavorites') }}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>

<style scoped>
.history-table {
  container-type: inline-size;
}

.history-table :deep(th),
.history-table :deep(td) {
  padding-inline: 0.5rem;
}

.history-table :deep(.history-sql) {
  min-width: 8rem;
  max-width: 0;
}

.history-table :deep(.history-actions) {
  position: sticky;
  right: 0;
  background-color: hsl(var(--background));
}

@container (width < 48rem) {
  .history-table :deep(thead) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }

  .history-table :deep(table),
  .history-table :deep(tbody) {
    display: block;
  }

  .history-table :deep(.history-entry) {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) minmax(0, 1fr) auto auto;
    grid-template-areas:
      "pin sql sql status actions"
      "connection connection database time duration";
    align-items: center;
    padding-block: 0.375rem;
  }

  .history-table :deep(td) {
    min-width: 0;
    max-width: none;
    padding-block: 0.125rem;
  }

  .history-table :deep(.history-pin) { grid-area: pin; }
  .history-table :deep(.history-sql) { grid-area: sql; }
  .history-table :deep(.history-connection) { grid-area: connection; }
  .history-table :deep(.history-database) { grid-area: database; }
  .history-table :deep(.history-status) { grid-area: status; justify-self: end; }
  .history-table :deep(.history-time) { grid-area: time; justify-self: end; }
  .history-table :deep(.history-duration) { grid-area: duration; justify-self: end; }
  .history-table :deep(.history-actions) {
    grid-area: actions;
    position: static;
    background-color: transparent;
  }
}
</style>
