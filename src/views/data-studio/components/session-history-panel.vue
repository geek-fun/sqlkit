<script setup lang="ts">
import type { AgentSession } from '@/store/dataStudioStore'
import { useIntervalFn, useTimestamp } from '@vueuse/core'
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import {
  formatSessionFullTimestamp,
  formatSessionRelativeTime,
  getArchiveDeletionTimestamp,
  getArchiveRemainingDays,
  normalizeCustomTitle,
  partitionSessions,
  resolveSessionDisplayTitle,
} from '@/common'
import { Button } from '@/components/ui/button'
import { toast } from '@/composables/useNotifications'
import { useAppStore } from '@/store'
import { useDataStudioStore } from '@/store/dataStudioStore'
import SessionListRow from './session-list-row.vue'

withDefaults(defineProps<{
  mode?: 'sidebar' | 'overlay'
  activeSessionId?: string
}>(), {
  mode: 'sidebar',
  activeSessionId: undefined,
})

const emit = defineEmits<{
  select: [sessionId: string]
  delete: [sessionId: string]
  newSession: []
  close: []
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
const list = computed(() => partitionSessions(store.sessions))
const expanded = ref({ pinned: true, archived: false })
const listId = useId()
const renamingId = ref<string>()
const sections = computed(() => (['pinned', 'recent', 'archived'] as const).map(key => ({
  key,
  sessions: list.value[key],
  label: t(`dataStudio.history.${key}`),
})).filter(section => section.sessions.length > 0))

const titleOf = (session: AgentSession) =>
  resolveSessionDisplayTitle(session, t('dataStudio.history.newChat'))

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
  <div class="flex flex-col h-full min-h-0 overflow-hidden">
    <div v-if="mode === 'overlay'" class="px-3 border-b flex shrink-0 h-10 items-center justify-between">
      <span class="text-body font-medium">{{ t('dataStudio.history.title') }}</span>
      <Button variant="ghost" size="icon" class="h-7 w-7" :aria-label="t('common.buttons.close')" @click="emit('close')">
        <span aria-hidden="true" class="i-lucide-x h-4 w-4" />
      </Button>
    </div>

    <div class="p-2 pb-1.5 shrink-0">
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

    <div class="px-2 pb-3 flex flex-1 flex-col gap-3 min-h-0 overflow-y-auto">
      <p v-if="!list.pinned.length && !list.recent.length" class="text-caption text-muted-foreground px-2 py-5 text-center">
        {{ t('dataStudio.history.noSessions') }}
      </p>
      <section
        v-for="section in sections"
        :key="section.key"
        class="flex shrink-0 flex-col gap-0.5"
        :class="{ 'pt-2 mt-auto border-t': section.key === 'archived' }"
      >
        <div v-if="section.key !== 'recent'" class="flex gap-0.5 items-center">
          <button
            type="button"
            class="text-caption text-muted-foreground font-medium px-1.5 py-1 rounded flex flex-1 gap-1.5 min-w-0 items-center hover:text-foreground focus-visible:outline-ring hover:bg-accent"
            :aria-expanded="expanded[section.key]"
            :aria-controls="`${listId}-${section.key}`"
            @click="expanded[section.key] = !expanded[section.key]"
          >
            <span
              aria-hidden="true"
              class="i-lucide-chevron-right shrink-0 h-3 w-3 motion-safe:transition-transform"
              :class="{ 'rotate-90': expanded[section.key] }"
            />
            <span class="truncate">{{ section.label }}</span>
            <span class="ml-auto tabular-nums">{{ section.sessions.length }}</span>
          </button>
          <RouterLink
            v-if="section.key === 'archived'"
            :to="{ path: '/settings', query: { tab: 'ai' } }"
            :title="retentionCaption"
            :aria-label="t('dataStudio.history.aiSettings')"
            class="text-muted-foreground rounded flex shrink-0 h-6 w-6 items-center justify-center hover:text-foreground focus-visible:outline-ring hover:bg-accent"
          >
            <span aria-hidden="true" class="i-lucide-settings h-3.5 w-3.5" />
          </RouterLink>
        </div>
        <h2 v-else class="text-caption text-muted-foreground font-medium px-1.5 py-1">
          {{ section.label }}
        </h2>

        <div
          v-show="section.key === 'recent' || expanded[section.key]"
          :id="`${listId}-${section.key}`"
        >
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
      </section>
    </div>
  </div>
</template>
