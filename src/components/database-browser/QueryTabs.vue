<script setup lang="ts">
import type { QueryTab as DesktopTab } from '@/store/tabStore'
import { nextTick, ref, watch } from 'vue'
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
import { Button } from '@/components/ui/button'
import { useLiquidIndicator } from '@/composables/useLiquidIndicator'

type QueryTab = Pick<DesktopTab, 'id' | 'name' | 'database' | 'schema' | 'isExecuting' | 'hasUnsavedChanges' | 'tableView' | 'erDiagram' | 'orphanFromConnectionId' | 'error'>

type Props = {
  touchLabel?: string
  tabs: QueryTab[]
  activeTabId: string | null
  allowNew?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  allowNew: true,
})

const emit = defineEmits<{
  (e: 'select', tabId: string): void
  (e: 'close', tabId: string): void
  (e: 'closeForce', tabId: string): void
  (e: 'new'): void
}>()

const { t } = useI18n()

const isOrphanTab = (tab: QueryTab) => tab.orphanFromConnectionId !== undefined

const showCloseDialog = ref(false)
const tabToClose = ref<QueryTab | null>(null)

const getTabTitle = (tab: QueryTab) => tab.tableView && props.tabs.some(other => other.id !== tab.id && other.name === tab.name)
  ? [tab.tableView.database, tab.tableView.schema, tab.name].filter(Boolean).join('.')
  : tab.name

function handleTabClick(tabId: string) {
  emit('select', tabId)
}

function handleCloseClick(event: MouseEvent, tab: QueryTab) {
  event.stopPropagation()

  triggerClose(tab.id)
}

function confirmClose() {
  if (tabToClose.value) {
    emit('closeForce', tabToClose.value.id)
    tabToClose.value = null
  }
  showCloseDialog.value = false
}

function cancelClose() {
  tabToClose.value = null
  showCloseDialog.value = false
}

function triggerClose(tabId: string) {
  const tab = props.tabs.find(t => t.id === tabId)
  if (!tab)
    return
  if (!props.touchLabel && tab.hasUnsavedChanges) {
    tabToClose.value = tab
    showCloseDialog.value = true
  }
  else {
    emit('close', tab.id)
  }
}

defineExpose({ triggerClose })

function handleNewTab() {
  emit('new')
}

const isActiveTab = (tabId: string) => props.activeTabId === tabId

const tabsStripRef = ref<HTMLElement | null>(null)
const focusTab = (id: string, focus = false) => {
  void nextTick(() => {
    const target = Array.from(tabsStripRef.value?.querySelectorAll<HTMLElement>('[role=tab]') ?? []).find(el => el.dataset.tabId === id)
    target?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (focus)
      target?.focus({ preventScroll: true })
  })
}
const move = (index: number) => {
  const tab = props.tabs[(index + props.tabs.length) % props.tabs.length]
  emit('select', tab.id)
  focusTab(tab.id, true)
}
watch(() => props.activeTabId, (id) => {
  if (props.touchLabel && id)
    focusTab(id)
}, { immediate: true })
const {
  visible: tabIndicatorVisible,
  isMoving: tabIndicatorMoving,
  indicatorStyle: tabIndicatorStyle,
} = useLiquidIndicator({
  containerRef: tabsStripRef,
  getActiveElement: () => tabsStripRef.value?.querySelector<HTMLElement>('.tab-item--active') ?? null,
  watchSources: [
    () => props.activeTabId,
    () => props.tabs.map(t => t.id).join(','),
  ],
})
</script>

<template>
  <div class="query-tabs bg-chrome flex shrink-0 items-stretch">
    <!-- Tabs -->
    <div
      ref="tabsStripRef" :role="touchLabel ? 'tablist' : undefined" :aria-label="touchLabel"
      class="flex flex-1 min-w-0 items-stretch relative overflow-x-auto"
      :class="{ 'query-tabs-strip--gliding': tabIndicatorMoving }"
    >
      <span
        v-show="tabIndicatorMoving && tabIndicatorVisible"
        aria-hidden="true"
        class="query-liquid-tab bg-background pointer-events-none left-0 top-0 absolute z-0"
        :style="tabIndicatorStyle"
      />
      <div
        v-for="(tab, index) in tabs"
        :key="tab.id"
        class="tab-item ui-pressable group text-body px-3 flex shrink-0 gap-1 cursor-pointer select-none items-center relative z-10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        :class="{
          'tab-item--active bg-background text-foreground font-medium': isActiveTab(tab.id),
          'bg-muted/30 text-muted-foreground transition-colors duration-150 hover:bg-background/50 hover:text-foreground motion-reduce:transition-none': !isActiveTab(tab.id),
          'opacity-60': isOrphanTab(tab),
        }"
        :tabindex="touchLabel ? undefined : 0"
        :title="[tab.database, tab.schema, tab.name].filter(Boolean).join('.')"
        @click="handleTabClick(tab.id)"
        @keydown.enter.self="handleTabClick(tab.id)"
        @keydown.space.self.prevent="handleTabClick(tab.id)"
      >
        <button
          v-if="touchLabel" class="tab-label ui-pressable" role="tab" :data-tab-id="tab.id"
          :aria-selected="isActiveTab(tab.id)" :aria-label="`${tab.name} · ${tab.database}`"
          :tabindex="isActiveTab(tab.id) ? 0 : -1"
          @keydown.right.prevent="move(index + 1)" @keydown.left.prevent="move(index - 1)"
          @keydown.home.prevent="move(0)" @keydown.end.prevent="move(tabs.length - 1)"
          @keydown.delete.prevent="triggerClose(tab.id)"
        >
          <span v-if="tab.error" class="danger i-lucide-circle-alert" :aria-label="String(tab.error)" />
          <span v-else class="i-lucide-file-code-2" />
          <span>{{ tab.name }}<small>{{ tab.database }}</small></span>
        </button>
        <template v-else>
          <!-- Orphan warning icon -->
          <svg
            v-if="isOrphanTab(tab)"
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="text-orange-500 flex-shrink-0"
            :title="t('components.queryTabs.orphan')"
          >
            <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 3 21h18a2 2 0 0 0 1.73-3Z" />
            <line x1="12" x2="12" y1="9" y2="13" />
            <line x1="12" x2="12.01" y1="17" y2="17" />
          </svg>

          <!-- Tab icon: ER diagram icon, table grid icon for table-view tabs, file icon for query tabs -->
          <svg
            v-if="tab.erDiagram"
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="text-muted-foreground flex-shrink-0"
          >
            <circle cx="12" cy="12" r="3" />
            <circle cx="19" cy="5" r="2" />
            <circle cx="5" cy="19" r="2" />
            <line x1="12" y1="12" x2="13.65" y2="5.87" />
            <line x1="12" y1="12" x2="6.35" y2="17.13" />
            <line x1="12" y1="12" x2="17" y2="14" />
          </svg>
          <svg
            v-else-if="tab.tableView"
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="text-muted-foreground flex-shrink-0"
          >
            <rect width="18" height="18" x="3" y="3" rx="2" />
            <path d="M3 9h18" />
            <path d="M3 15h18" />
            <path d="M9 3v18" />
          </svg>
          <svg
            v-else
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="text-muted-foreground flex-shrink-0"
          >
            <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>

          <!-- Tab title (reserves medium-weight width so switching active tab never shifts neighbors) -->
          <span class="tab-title-stack max-w-32 min-w-0" :data-label="getTabTitle(tab)" :title="getTabTitle(tab)">
            <span class="truncate">{{ getTabTitle(tab) }}</span>
          </span>
        </template>
        <!-- Unsaved indicator -->
        <span
          v-if="tab.hasUnsavedChanges"
          class="rounded-full bg-orange-500 flex-shrink-0 h-2 w-2"
          :title="t('components.queryTabs.unsaved')"
        />

        <!-- Executing indicator -->
        <svg
          v-if="tab.isExecuting"
          class="text-primary-text flex-shrink-0 h-3 w-3 motion-safe:animate-spin"
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
        >
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>

        <!-- Close button -->
        <button
          class="ui-pressable rounded flex flex-shrink-0 h-4 w-4 transition-[opacity,background-color] duration-150 items-center justify-center focus-visible:outline-none hover:bg-muted-foreground/20 focus-visible:opacity-100 group-hover:opacity-100 focus-visible:ring-1 focus-visible:ring-ring motion-reduce:transition-none"
          :class="{ 'opacity-0': !touchLabel && !isActiveTab(tab.id), 'tab-close': touchLabel }"
          :aria-label="touchLabel ? `${t('common.buttons.close')} ${tab.name} · ${tab.database}` : t('common.buttons.close')"
          @click="handleCloseClick($event, tab)"
        >
          <span class="i-lucide-x shrink-0 h-3 w-3" />
        </button>
      </div>
    </div>

    <!-- New tab button -->
    <Button
      v-if="props.allowNew"
      variant="ghost"
      size="icon"
      class="text-muted-foreground shrink-0 h-7 w-7 hover:text-foreground"
      :title="t('components.queryTabs.new')" :aria-label="t('components.queryTabs.new')"
      @click="handleNewTab"
    >
      <span class="i-lucide-plus shrink-0 h-3.5 w-3.5" />
    </Button>

    <slot />
    <!-- Unsaved changes dialog -->
    <AlertDialog v-model:open="showCloseDialog">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ t('components.queryTabs.closeDialog.title') }}</AlertDialogTitle>
          <AlertDialogDescription>
            {{ t('components.queryTabs.closeDialog.message', { name: tabToClose?.name || '' }) }}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel @click="cancelClose">
            {{ t('common.buttons.cancel') }}
          </AlertDialogCancel>
          <AlertDialogAction
            @click="confirmClose"
          >
            {{ t('components.queryTabs.closeDialog.discard') }}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>

<style scoped>
.query-tabs {
  height: 35px;
  border-bottom: 0.5px solid var(--workspace-divider, hsl(var(--border)));
}

.tab-item {
  min-width: 0;
  max-width: 200px;
  border-right: 0.5px solid var(--workspace-divider, hsl(var(--border)));
}

.query-tabs-strip--gliding .tab-item--active {
  background-color: transparent;
}

.query-liquid-tab {
  box-shadow: var(--liquid-sheen);
  transform-origin: center center;
  will-change: transform, width, height;
}

@supports not (border-width: 0.5px) {
  .query-tabs {
    border-bottom-width: 1px;
  }

  .tab-item {
    border-right-width: 1px;
  }
}

.tab-title-stack {
  display: grid;
}

.tab-title-stack::after {
  content: attr(data-label);
  content: attr(data-label) / '';
  font-weight: 500;
  height: 0;
  visibility: hidden;
  overflow: hidden;
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
}
</style>
