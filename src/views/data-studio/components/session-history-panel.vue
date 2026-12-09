<script setup lang="ts">
import type { AgentSession } from '@/store/dataStudioStore'
import { useIntervalFn, useTimestamp } from '@vueuse/core'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import {
  filterSessions,
  formatSessionFullTimestamp,
  formatSessionRelativeTime,
  getArchiveDeletionTimestamp,
  getArchiveRemainingDays,
  normalizeCustomTitle,
  partitionSessions,
  resolveSessionDisplayTitle,
} from '@/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useLiquidIndicator } from '@/composables/useLiquidIndicator'
import { toast } from '@/composables/useNotifications'
import { useAppStore } from '@/store'
import { useDataStudioStore } from '@/store/dataStudioStore'
import SessionListRow from './session-list-row.vue'

const props = withDefaults(defineProps<{
  mode?: 'sidebar' | 'overlay'
  activeSessionId?: string
  searchOpen?: boolean
  searchInputId?: string
}>(), {
  mode: 'sidebar',
  activeSessionId: undefined,
  searchOpen: false,
  searchInputId: undefined,
})

const emit = defineEmits<{
  'select': [sessionId: string]
  'delete': [sessionId: string]
  'newSession': []
  'close': []
  'update:searchOpen': [open: boolean]
  'focusSearchToggle': []
}>()

const { t, locale } = useI18n()
const appStore = useAppStore()
const store = useDataStudioStore()
const now = useTimestamp({
  scheduler: callback => useIntervalFn(callback, 60_000),
})
const retentionDays = computed(() => appStore.llmSettings.chat.archiveRetentionDays)
const retentionCaption = computed(() => retentionDays.value > 0
  ? t('dataStudio.history.retentionCaption', { days: retentionDays.value })
  : t('dataStudio.history.retentionDisabled'))

const titleOf = (session: AgentSession) =>
  resolveSessionDisplayTitle(session, t('dataStudio.history.newChat'))

const listScrollRef = ref<HTMLElement | null>(null)
const {
  visible: activeRowVisible,
  isMoving: activeRowMoving,
  indicatorStyle: activeRowStyle,
} = useLiquidIndicator({
  containerRef: listScrollRef,
  getActiveElement: () => {
    const active = listScrollRef.value?.querySelector<HTMLElement>('li[data-session-active="true"]') ?? null
    if (!active || active.closest('[aria-hidden="true"]'))
      return null
    return active
  },
  watchSources: [
    () => props.activeSessionId,
  ],
})

const overlaySearchOpen = ref(false)
const isSearchOpen = computed({
  get: () => props.mode === 'sidebar'
    ? props.searchOpen
    : overlaySearchOpen.value,
  set: (value: boolean) => {
    if (props.mode === 'sidebar')
      emit('update:searchOpen', value)
    else
      overlaySearchOpen.value = value
  },
})
const searchQuery = ref('')
const fallbackSearchInputId = useId()
const resolvedSearchInputId = computed(() => props.searchInputId ?? fallbackSearchInputId)
const overlaySearchToggle = useTemplateRef<{ $el: HTMLButtonElement }>('overlaySearchToggle')
const searchInput = useTemplateRef<{ $el: HTMLInputElement }>('searchInput')
const hasActiveSearch = computed(() => searchQuery.value.trim().length > 0)

const focusSearch = () => {
  void nextTick(() => searchInput.value?.$el.focus({ preventScroll: true }))
}

watch(isSearchOpen, (open) => {
  if (open)
    focusSearch()
  else
    searchQuery.value = ''
})

const toggleOverlaySearch = () => {
  isSearchOpen.value = !isSearchOpen.value
}

const clearSearch = () => {
  searchQuery.value = ''
  focusSearch()
}

const handleSearchEscape = () => {
  if (searchQuery.value) {
    searchQuery.value = ''
    return
  }
  isSearchOpen.value = false
  if (props.mode === 'sidebar')
    emit('focusSearchToggle')
  else
    void nextTick(() => overlaySearchToggle.value?.$el.focus())
}

defineExpose({ focusSearch })

const visibleSessions = computed(() => filterSessions(store.sessions, searchQuery.value, titleOf))
const list = computed(() => partitionSessions(visibleSessions.value))
const expanded = ref({ pinned: true, archived: false })
const listId = useId()
const renamingId = ref<string>()
const sections = computed(() => (['pinned', 'recent', 'archived'] as const).map(key => ({
  key,
  sessions: list.value[key],
  label: t(`dataStudio.history.${key}`),
})).filter(section => section.sessions.length > 0))

const getRelativeTime = (timestamp: number) =>
  formatSessionRelativeTime(timestamp, now.value, locale.value, {
    justNow: t('dataStudio.history.justNow'),
    minutesAgo: minutes => t('dataStudio.history.minutesAgo', { count: minutes }),
    yesterday: t('dataStudio.history.yesterday'),
  })

const getDisplayTime = (session: AgentSession) => {
  if (session.archived_at == null)
    return getRelativeTime(session.updated_at)
  const remaining = getArchiveRemainingDays(session.archived_at, retentionDays.value, now.value)
  if (remaining === null)
    return getRelativeTime(session.archived_at)
  return remaining === 0
    ? t('dataStudio.history.deletesToday')
    : t('dataStudio.history.deletesInDays', remaining, {
        named: { days: remaining },
      })
}

const getTimeTooltip = (session: AgentSession) => {
  if (session.archived_at == null)
    return formatSessionFullTimestamp(session.updated_at, locale.value)
  const archived = formatSessionFullTimestamp(session.archived_at, locale.value)
  const expiry = getArchiveDeletionTimestamp(session.archived_at, retentionDays.value)
  return expiry == null
    ? t('dataStudio.history.archivedTooltip', { archived })
    : t('dataStudio.history.archivedWithDeleteTooltip', {
        archived,
        expires: formatSessionFullTimestamp(expiry, locale.value),
      })
}

const changeSession = async (operation: () => Promise<unknown>) => {
  try {
    await operation()
  }
  catch (error) {
    toast.error(t('dataStudio.history.updateFailed'), {
      description: String(error),
    })
  }
}

const submitRename = (session: AgentSession, draft: string) => {
  renamingId.value = undefined
  const title = normalizeCustomTitle(draft)
  if (title && title !== titleOf(session))
    void changeSession(() => store.renameSession(session.id, title))
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0 overflow-hidden" :class="{ 'pt-2': mode === 'sidebar' }">
    <div v-if="mode === 'overlay'" class="px-3 flex shrink-0 gap-1 h-10 items-center justify-between">
      <span class="text-body font-medium min-w-0 truncate">{{ t('dataStudio.history.title') }}</span>
      <div class="flex shrink-0 gap-0.5 items-center">
        <TooltipProvider disable-hoverable-content>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                ref="overlaySearchToggle"
                type="button"
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground hover:text-foreground"
                :class="{ 'bg-accent text-foreground': isSearchOpen }"
                :aria-label="t('dataStudio.history.search')"
                :aria-expanded="isSearchOpen"
                :aria-controls="isSearchOpen ? resolvedSearchInputId : undefined"
                @click="toggleOverlaySearch"
              >
                <span aria-hidden="true" class="i-lucide-search h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ t('dataStudio.history.search') }}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <Button type="button" variant="ghost" size="icon-sm" :aria-label="t('common.buttons.close')" @click="emit('close')">
          <span aria-hidden="true" class="i-lucide-x h-4 w-4" />
        </Button>
      </div>
    </div>

    <div
      class="session-search-collapse shrink-0"
      :class="{
        'session-search-collapse--open': isSearchOpen,
        'mt-1.5': mode === 'overlay',
      }"
      :aria-hidden="!isSearchOpen"
      :inert="!isSearchOpen"
    >
      <div class="session-search-inner min-h-0 overflow-hidden">
        <div class="px-2 pb-1.5 pt-0.5">
          <div class="flex items-center relative">
            <span aria-hidden="true" class="i-lucide-search text-muted-foreground h-3.5 w-3.5 pointer-events-none left-2.5 absolute" />
            <Input
              :id="resolvedSearchInputId"
              ref="searchInput"
              v-model="searchQuery"
              role="searchbox"
              class="session-search-input text-body pl-7 border-border h-7 focus-visible:ring-0"
              :class="searchQuery ? 'pr-7' : 'pr-2'"
              :placeholder="t('dataStudio.history.searchPlaceholder')"
              :aria-label="t('dataStudio.history.search')"
              @keydown.esc.prevent="handleSearchEscape"
            />
            <Button
              v-if="searchQuery"
              type="button"
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground h-5 w-5 right-1 absolute hover:text-foreground"
              :aria-label="t('dataStudio.history.clearSearch')"
              @click="clearSearch"
            >
              <span aria-hidden="true" class="i-lucide-x h-3 w-3" />
            </Button>
          </div>
        </div>
      </div>
    </div>

    <div class="px-2 pb-1.5 shrink-0">
      <Button
        type="button"
        variant="ghost"
        class="text-body px-2 border-0 bg-transparent gap-2 w-full justify-start"
        @click="emit('newSession')"
      >
        <span aria-hidden="true" class="rounded-full bg-foreground/10 flex shrink-0 h-5 w-5 items-center justify-center">
          <span class="i-lucide-plus h-3 w-3" />
        </span>
        <span class="min-w-0 truncate">{{ t('dataStudio.history.newChat') }}</span>
      </Button>
    </div>

    <div
      ref="listScrollRef"
      class="px-2 pb-3 flex flex-1 flex-col gap-3 min-h-0 relative overflow-y-auto"
      :class="{ 'session-list--gliding': activeRowMoving }"
    >
      <span
        v-show="activeRowMoving && activeRowVisible"
        aria-hidden="true"
        class="session-liquid-pill rounded-lg pointer-events-none left-0 top-0 absolute z-0"
        :style="activeRowStyle"
      />
      <p
        v-if="hasActiveSearch && sections.length === 0"
        role="status"
        class="text-caption text-muted-foreground px-2 py-5 text-center"
      >
        {{ t('dataStudio.history.noSearchResults') }}
      </p>
      <p v-else-if="!hasActiveSearch && !list.pinned.length && !list.recent.length" class="text-caption text-muted-foreground px-2 py-5 text-center">
        {{ t('dataStudio.history.noSessions') }}
      </p>
      <section
        v-for="section in sections"
        :key="section.key"
        class="flex shrink-0 flex-col gap-0.5"
        :class="{
          'pt-2': section.key === 'archived',
          'mt-auto': section.key === 'archived' && !hasActiveSearch,
        }"
      >
        <div v-if="section.key !== 'recent'" class="flex gap-0.5 items-center">
          <button
            type="button"
            class="ui-pressable text-caption text-muted-foreground font-medium px-1.5 py-1 rounded flex flex-1 gap-1.5 min-w-0 cursor-pointer transition-colors duration-150 items-center hover:text-foreground focus-visible:outline-ring hover:bg-accent motion-reduce:transition-none"
            :aria-expanded="hasActiveSearch || expanded[section.key]"
            :aria-controls="`${listId}-${section.key}`"
            @click="expanded[section.key] = !expanded[section.key]"
          >
            <span
              aria-hidden="true"
              class="i-lucide-chevron-right shrink-0 h-3 w-3 duration-150 motion-safe:transition-transform"
              :class="{ 'rotate-90': hasActiveSearch || expanded[section.key] }"
            />
            <span class="truncate">{{ section.label }}</span>
            <span class="ml-auto tabular-nums">{{ section.sessions.length }}</span>
          </button>
          <RouterLink
            v-if="section.key === 'archived'"
            :to="{ path: '/settings', query: { tab: 'ai' } }"
            :title="retentionCaption"
            :aria-label="t('dataStudio.history.aiSettings')"
            class="ui-pressable text-muted-foreground rounded flex shrink-0 h-6 w-6 transition-colors duration-150 items-center justify-center hover:text-foreground focus-visible:outline-ring hover:bg-accent motion-reduce:transition-none"
          >
            <span aria-hidden="true" class="i-lucide-settings h-3.5 w-3.5" />
          </RouterLink>
        </div>
        <h2 v-else class="text-caption text-muted-foreground font-medium px-1.5 py-1">
          {{ section.label }}
        </h2>

        <div
          :id="`${listId}-${section.key}`"
          class="section-collapse"
          :class="{ 'section-collapse--open': section.key === 'recent' || hasActiveSearch || expanded[section.key] }"
          :aria-hidden="!(section.key === 'recent' || hasActiveSearch || expanded[section.key])"
          :inert="!(section.key === 'recent' || hasActiveSearch || expanded[section.key])"
        >
          <div class="min-h-0 overflow-hidden">
            <ul class="flex flex-col gap-0.5" :aria-label="section.label">
              <SessionListRow
                v-for="session in section.sessions"
                :key="session.id"
                :session="session"
                :title="titleOf(session)"
                :time="getDisplayTime(session)"
                :time-tooltip="getTimeTooltip(session)"
                :active="session.id === activeSessionId"
                :renaming="session.id === renamingId"
                @select="emit('select', session.id)"
                @pin="changeSession(() => store.togglePinSession(session.id))"
                @rename="renamingId = session.id"
                @submit="submitRename(session, $event)"
                @cancel="renamingId = undefined"
                @archive="changeSession(() => store.archiveSession(session.id))"
                @unarchive="changeSession(() => store.unarchiveSession(session.id))"
                @delete="emit('delete', session.id)"
              />
            </ul>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.session-search-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 180ms cubic-bezier(0.32, 0, 0.24, 1),
    opacity 130ms ease-out;
}

.session-search-collapse--open {
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
    grid-template-rows 220ms cubic-bezier(0.32, 0, 0.24, 1),
    opacity 180ms ease-out 30ms;
}

.session-search-inner {
  transform: translateY(-4px);
  transition: transform 180ms cubic-bezier(0.32, 0, 0.24, 1);
}

.session-search-collapse--open .session-search-inner {
  transform: translateY(0);
  transition: transform 220ms cubic-bezier(0.32, 0, 0.24, 1);
}

.session-search-input {
  transition:
    border-color 140ms ease,
    box-shadow 140ms ease;
}

.session-search-input:hover {
  border-color: hsl(var(--input) / 0.7);
}

.session-search-input:focus-visible {
  border-color: hsl(var(--ring));
  box-shadow: 0 0 0 1.5px hsl(var(--ring) / 0.14);
}

.session-liquid-pill {
  background-color: var(--list-active-bg);
  box-shadow: var(--liquid-sheen);
  transform-origin: center center;
  will-change: transform, width, height;
}

.session-list--gliding :deep(.session-list-row--active) {
  background-color: transparent;
  transition: none;
}

.section-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 180ms cubic-bezier(0.32, 0, 0.24, 1),
    opacity 130ms ease-out;
}

.section-collapse--open {
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
    grid-template-rows 200ms cubic-bezier(0.32, 0, 0.24, 1),
    opacity 160ms ease-out 20ms;
}

@media (prefers-reduced-motion: reduce) {
  .session-search-collapse,
  .session-search-collapse--open,
  .session-search-inner,
  .session-search-collapse--open .session-search-inner,
  .session-search-input,
  .section-collapse,
  .section-collapse--open {
    transition: none;
    transform: none;
  }
}
</style>
