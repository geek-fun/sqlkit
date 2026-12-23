<script setup lang="ts">
import type { ServerConnection } from '@/store/connectionStore'
import { onClickOutside, useEventListener, useWindowSize } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { resolveSessionDisplayTitle } from '@/common'
import ChatPanel from '@/components/chat-panel.vue'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
// NOTE: without this import the <PaidGate> tag resolves to an unknown element
// and the page renders its content completely ungated (no auto-import plugin
// exists in this repo — components must be imported explicitly).
import { PaidGate } from '@/components/upgrade'
import { useDatabaseIcon } from '@/composables/useDatabaseIcon'
import { useDataStudioChatAgent } from '@/composables/useDataStudioChatAgent'
import { usePlatform } from '@/composables/usePlatform'
import { isMobile } from '@/mobile/platform'
import { useAppStore } from '@/store'
import { DatabaseType, useConnectionStore } from '@/store/connectionStore'
import { useDataStudioStore } from '@/store/dataStudioStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import ArchivedSessionBanner from '@/views/data-studio/components/archived-session-banner.vue'
import DeleteSessionDialog from '@/views/data-studio/components/delete-session-dialog.vue'
import ModifySourceModal from '@/views/data-studio/components/modify-source-modal.vue'
import SessionHistoryPanel from '@/views/data-studio/components/session-history-panel.vue'

const { t } = useI18n()
const connectionStore = useConnectionStore()
const { connections } = storeToRefs(connectionStore)
const entitlementStore = useEntitlementStore()
const dataStudioStore = useDataStudioStore()
const { attachedSources, activeSession, sidebarOpen, canNavigateBack, canNavigateForward } = storeToRefs(dataStudioStore)
const { isMac, altKey } = usePlatform()
const backShortcut = computed(() => isMac.value
  ? '⌘['
  : `${altKey.value}←`)
const forwardShortcut = computed(() => isMac.value
  ? '⌘]'
  : `${altKey.value}→`)

const { getDatabaseIcon } = useDatabaseIcon()

// All PG-wire and MySQL-wire compatible databases + popular standalone engines
// Knowledge blocks exist for PostgreSQL, MySQL, SQL Server, SQLite dialects;
// wire-compatible types use the same SQL dialect through their respective bridge.
const AGENT_SUPPORTED_TYPES = new Set<DatabaseType>([
  // Native adapters (direct knowledge blocks)
  DatabaseType.POSTGRESQL,
  DatabaseType.MYSQL,
  DatabaseType.SQLITE,
  DatabaseType.SQLSERVER,
  // PG-wire compatible
  DatabaseType.MARIADB,
  DatabaseType.COCKROACHDB,
  DatabaseType.REDSHIFT,
  DatabaseType.YUGABYTEDB,
  DatabaseType.TIMESCALEDB,
  DatabaseType.KINGBASEES,
  DatabaseType.GAUSSDB,
  DatabaseType.HIGHGO,
  DatabaseType.UXDB,
  DatabaseType.OPENGAUSS,
  DatabaseType.GBASE8C,
  DatabaseType.QUESTDB,
  DatabaseType.VASTBASE,
  DatabaseType.YASHANDB,
  DatabaseType.GREENPLUM,
  DatabaseType.ENTERPRISEDB,
  DatabaseType.CRATEDB,
  DatabaseType.MATERIALIZE,
  DatabaseType.ALLOYDB,
  DatabaseType.CLOUDSQLPG,
  DatabaseType.FUJITSUPG,
  // MySQL-wire compatible
  DatabaseType.TIDB,
  DatabaseType.OCEANBASE,
  DatabaseType.TDSQL,
  DatabaseType.POLARDB,
  DatabaseType.DAMENG,
  DatabaseType.DORIS,
  DatabaseType.SELECTDB,
  DatabaseType.STARROCKS,
  DatabaseType.DATABEND,
  DatabaseType.GOLDENDB,
  DatabaseType.MANTICORESEARCH,
  DatabaseType.SINGLESTOREMEMSQL,
  DatabaseType.CLOUDSQLMYSQL,
  // Popular standalone engines (well-known syntax, LLM understands them)
  DatabaseType.DUCKDB,
  DatabaseType.ORACLE,
])

const {
  isLoading,
  error,
  messages,
  sendMessage,
  handleConfirmation: rawHandleConfirmation,
  cancelSession,
  dismissError,
  activeSessionSources,
  lastSettings,
  initContextSettings,
  stopReason,
  stopMessage,
  progress,
} = useDataStudioChatAgent()

function handleConfirmation(msgId: string, event: { toolCallId: string, action: 'allow_once' | 'allow_always' | 'deny' | 'deny_always' | 'cancel' }) {
  rawHandleConfirmation(msgId, event.toolCallId, event.action)
}

const pendingDeleteId = ref<string>()
const isArchived = computed(() => activeSession.value?.archived_at != null)
const sessionTitle = computed(() => activeSession.value
  ? resolveSessionDisplayTitle(activeSession.value, t('dataStudio.history.newChat'))
  : t('dataStudio.history.newChat'))
const sidebarLabel = computed(() => t(sidebarOpen.value
  ? 'dataStudio.history.collapseSidebar'
  : 'dataStudio.history.expandSidebar'))
const searchInputId = 'data-studio-conversation-search'
const searchOpen = ref(false)
const searchToggle = useTemplateRef<{ $el: HTMLButtonElement }>('searchToggle')
const historyPanel = useTemplateRef<InstanceType<typeof SessionHistoryPanel>>('historyPanel')

const toggleConversationSearch = () => {
  if (!sidebarOpen.value) {
    dataStudioStore.toggleSidebar()
    searchOpen.value = true
    void nextTick(() => historyPanel.value?.focusSearch())
    return
  }
  searchOpen.value = !searchOpen.value
  if (searchOpen.value)
    void nextTick(() => historyPanel.value?.focusSearch())
}

const focusSearchToggle = () => {
  void nextTick(() => searchToggle.value?.$el.focus())
}

watch(sidebarOpen, (open) => {
  if (!open && searchOpen.value)
    searchOpen.value = false
})
const permissionTrigger = useTemplateRef<HTMLButtonElement>('permissionTrigger')
const permissionMenuSessionId = ref<string>()
const permissionMenuOpen = computed(() =>
  permissionMenuSessionId.value !== undefined && permissionMenuSessionId.value === activeSession.value?.id,
)
const showModifyModal = ref(false)
const selectedSource = ref<{ sessionId: string, sourceId: string }>()
const addingSource = ref(false)
const sourceError = ref('')
const addSourceOpen = ref(false)
const addSourceQuery = ref('')
const addSourceSelectedId = ref('')
const addSourceMode = ref<'Ask' | 'Inherit'>('Inherit')
const addSourcePickerRef = ref<HTMLElement | null>(null)

function resetAddSourceState() {
  sourceError.value = ''
  addSourceOpen.value = false
  addSourceQuery.value = ''
  addSourceSelectedId.value = ''
  addSourceMode.value = 'Inherit'
}

onClickOutside(addSourcePickerRef, resetAddSourceState)

const emptyHint = computed(() =>
  activeSessionSources.value.length > 0
    ? t('dataStudio.agent.emptyState')
    : t('dataStudio.agent.noSource'),
)

const sessionPermissionsMode = computed(() => activeSession.value?.permissionsMode ?? 'Ask')

const availableAddConnections = computed(() => {
  const sessionConnIds = new Set(
    activeSessionSources.value.flatMap((s) => {
      const attached = attachedSources.value.find(a => a.sourceId === s.sourceId)
      return attached?.kind === 'database'
        ? [(attached as { connectionId: string }).connectionId]
        : []
    }),
  )
  return connections.value.filter(
    conn =>
      !sessionConnIds.has(String(conn.id ?? ''))
      && AGENT_SUPPORTED_TYPES.has(conn.type as DatabaseType),
  )
})

const filteredAddConnections = computed(() => {
  const q = addSourceQuery.value.toLowerCase().trim()
  return q
    ? availableAddConnections.value.filter(
        c => c.name.toLowerCase().includes(q) || c.type.toLowerCase().includes(q),
      )
    : availableAddConnections.value
})

const addSourceEmptyMessage = computed(() => {
  if (connections.value.length === 0)
    return t('dataStudio.addSource.noConnections')
  if (availableAddConnections.value.length === 0)
    return t('dataStudio.addSource.allAttached')
  return t('dataStudio.addSource.noConnections')
})

function getConnectionMeta(conn: ServerConnection): string {
  const label = conn.type
  if (conn.type === DatabaseType.SQLITE)
    return `${label} • ${conn.host}`
  return `${label} • ${conn.host}:${conn.port}`
}

function getConnectionIcon(type: string): string {
  return getDatabaseIcon(type as DatabaseType)
}

function selectAddConnection(conn: ServerConnection) {
  addSourceSelectedId.value = String(conn.id)
}

async function confirmAddSource() {
  if (!addSourceSelectedId.value || addingSource.value || isArchived.value)
    return
  const conn = connections.value.find(c => String(c.id) === addSourceSelectedId.value)
  if (!conn || conn.id === undefined)
    return

  const mode = addSourceMode.value === 'Ask'
    ? 'custom'
    : 'inherit'
  addingSource.value = true
  sourceError.value = ''
  let targetId = dataStudioStore.activeSession?.id
  try {
    if (!targetId)
      targetId = (await dataStudioStore.getOrCreateSession()).id
    const newSource = await dataStudioStore.addDatabaseSourceFromConnection({
      connectionId: String(conn.id),
      name: conn.name,
      databaseType: conn.type as 'POSTGRESQL' | 'MYSQL' | 'SQLSERVER' | 'SQLITE',
      permissions: {
        read: true,
        create: false,
        update: false,
        delete: false,
      },
    })

    await dataStudioStore.attachSourceToActiveSession(newSource.sourceId, targetId, mode)
    if (activeSession.value?.id === targetId)
      resetAddSourceState()
  }
  catch (err) {
    if (targetId && (targetId !== activeSession.value?.id || !addSourceOpen.value))
      dataStudioStore.setSessionError(targetId, String(err))
    else
      sourceError.value = String(err)
  }
  finally {
    addingSource.value = false
  }
}

const togglePermissionMenu = () => {
  permissionMenuSessionId.value = permissionMenuOpen.value ? undefined : activeSession.value?.id
}

const setAutoMode = async (auto: boolean) => {
  if (!permissionMenuOpen.value)
    return

  permissionMenuSessionId.value = undefined
  permissionTrigger.value?.focus()
  const targetId = activeSession.value?.id
  try {
    await dataStudioStore.setSessionPermissionsMode(auto ? 'Auto' : 'Ask')
  }
  catch (error) {
    if (targetId)
      dataStudioStore.setSessionError(targetId, String(error))
  }
}

const reloadIfIdle = (sessionId: string) => {
  if (!sessionId)
    return
  const session = dataStudioStore.sessions.find(item => item.id === sessionId)
  if (session && session.status !== 'running' && session.status !== 'waiting_confirmation')
    void dataStudioStore.reloadSessionMessages(sessionId)
}

const { width: studioWidth } = useWindowSize()
const closeCompactHistory = () => {
  if (isMobile && studioWidth.value < 768 && sidebarOpen.value) {
    dataStudioStore.toggleSidebar()
  }
}
watch(() => studioWidth.value < 768, closeCompactHistory, { immediate: true })

const switchSession = (sessionId: string) => {
  closeCompactHistory()
  dataStudioStore.setActiveSession(sessionId)
  reloadIfIdle(sessionId)
}

const startNewSession = () => {
  closeCompactHistory()
  dataStudioStore.setActiveSession('')
}

const goBack = () => {
  if (!canNavigateBack.value)
    return
  const targetId = dataStudioStore.navigateBack()
  if (targetId !== undefined)
    reloadIfIdle(targetId)
}

const goForward = () => {
  if (!canNavigateForward.value)
    return
  const targetId = dataStudioStore.navigateForward()
  if (targetId !== undefined)
    reloadIfIdle(targetId)
}

const handleNavigationShortcut = (event: KeyboardEvent) => {
  if (!entitlementStore.isLocalUltimate || event.defaultPrevented || event.isComposing)
    return
  if (document.querySelector('[role="dialog"], [role="alertdialog"]'))
    return

  const isBack = isMac.value
    ? event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === '['
    : event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.key === 'ArrowLeft'
  const isForward = isMac.value
    ? event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === ']'
    : event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.key === 'ArrowRight'

  if (isBack && canNavigateBack.value) {
    event.preventDefault()
    goBack()
  }
  else if (isForward && canNavigateForward.value) {
    event.preventDefault()
    goForward()
  }
}

useEventListener(window, 'keydown', handleNavigationShortcut)

watch(() => activeSession.value?.id, (id) => {
  showModifyModal.value = false
  resetAddSourceState()
  permissionMenuSessionId.value = undefined
  if (id)
    void dataStudioStore.loadConfirmationRulesFromDb(id)
})

watch([
  () => activeSession.value?.id,
  () => activeSession.value?.model_id,
], () => {
  void initContextSettings(true)
})

function openModifyModal(sourceId: string) {
  if (!activeSession.value || isArchived.value)
    return
  selectedSource.value = { sessionId: activeSession.value.id, sourceId }
  showModifyModal.value = true
}

async function onModelChange(modelId: string) {
  const sess = dataStudioStore.activeSession
  if (sess?.id) {
    dataStudioStore.setSessionModelId(sess.id, modelId)
  }
}

async function initDataStudio() {
  await dataStudioStore.purgeExpiredArchivedSessions().catch(() => {})
  await dataStudioStore.loadSessions()
  await connectionStore.fetchConnections()
  await dataStudioStore.loadAttachedSourcesFromDb()
  await initContextSettings()
}

onMounted(async () => {
  if (entitlementStore.isLocalUltimate) {
    await initDataStudio()
  }
})

// while gated, the store/session loads stay dormant; a restored subscription
// initializes the page in place
watch(
  () => entitlementStore.isLocalUltimate,
  (ultimate) => {
    if (ultimate)
      void initDataStudio()
  },
)

const appStore = useAppStore()
const { llmSettings } = storeToRefs(appStore)

function syncAllProviderModels() {
  llmSettings.value.providers
    .filter(p => p.enabled)
    .forEach(p => appStore.syncProviderModels(p.id).catch(() => {}))
}
</script>

<template>
  <div
    class="data-studio-layout h-full w-full"
    :class="{ 'data-studio-layout--collapsed': !sidebarOpen }"
  >
    <Teleport v-if="entitlementStore.isLocalUltimate" to="#app-main-bar-leading" defer>
      <TooltipProvider disable-hoverable-content>
        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              class="text-muted-foreground shrink-0 h-8 w-8 hover:text-foreground"
              :aria-label="sidebarLabel"
              :aria-expanded="sidebarOpen"
              :data-mobile-back="isMobile && studioWidth < 768 && sidebarOpen ? 'history' : undefined"
              aria-controls="data-studio-conversations"
              @click="dataStudioStore.toggleSidebar()"
            >
              <span aria-hidden="true" class="h-4 w-4" :class="sidebarOpen ? 'i-lucide-panel-left-close' : 'i-lucide-panel-left-open'" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{{ sidebarLabel }}</TooltipContent>
        </Tooltip>
        <div class="flex-1 h-full min-w-1" :data-tauri-drag-region="isMobile ? undefined : ''" />
        <div class="flex shrink-0 gap-0.5 items-center">
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                ref="searchToggle"
                type="button"
                variant="ghost"
                size="icon"
                class="text-muted-foreground shrink-0 h-8 w-8 hover:text-foreground"
                :class="{ 'bg-accent text-foreground': searchOpen }"
                :aria-label="t('dataStudio.history.search')"
                :aria-expanded="searchOpen"
                :aria-controls="searchOpen ? searchInputId : undefined"
                @click="toggleConversationSearch"
              >
                <span aria-hidden="true" class="i-lucide-search h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ t('dataStudio.history.search') }}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                class="text-muted-foreground shrink-0 h-8 w-8 hover:text-foreground"
                :class="!canNavigateBack && 'opacity-40 cursor-not-allowed hover:bg-transparent hover:text-muted-foreground'"
                :aria-label="t('dataStudio.history.back')"
                :aria-disabled="!canNavigateBack || undefined"
                @click="goBack"
              >
                <span aria-hidden="true" class="i-lucide-chevron-left h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ t('dataStudio.history.back') }} ({{ backShortcut }})</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                class="text-muted-foreground shrink-0 h-8 w-8 hover:text-foreground"
                :class="!canNavigateForward && 'opacity-40 cursor-not-allowed hover:bg-transparent hover:text-muted-foreground'"
                :aria-label="t('dataStudio.history.forward')"
                :aria-disabled="!canNavigateForward || undefined"
                @click="goForward"
              >
                <span aria-hidden="true" class="i-lucide-chevron-right h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ t('dataStudio.history.forward') }} ({{ forwardShortcut }})</TooltipContent>
          </Tooltip>
        </div>
      </TooltipProvider>
    </Teleport>

    <Teleport v-if="entitlementStore.isLocalUltimate" to="#app-main-bar-title" defer>
      <Transition name="pin-pop">
        <span v-if="activeSession?.pinned_at != null" aria-hidden="true" class="i-lucide-pin text-muted-foreground shrink-0 h-3.5 w-3.5" />
      </Transition>
      <Transition name="title-swap" mode="out-in">
        <h1 :key="sessionTitle" class="text-body font-medium min-w-0 select-none truncate" :title="sessionTitle" :data-tauri-drag-region="isMobile ? undefined : ''">
          {{ sessionTitle }}
        </h1>
      </Transition>
    </Teleport>

    <Teleport v-if="entitlementStore.isLocalUltimate" to="#app-main-bar-actions" defer>
      <Transition name="fade-scale">
        <TooltipProvider v-if="isLoading && !isArchived">
          <Tooltip>
            <TooltipTrigger as-child>
              <Button variant="ghost" size="icon" class="text-destructive-text shrink-0 h-8 w-8" :aria-label="t('dataStudio.agent.stop')" @click="cancelSession">
                <span aria-hidden="true" class="i-carbon-stop-filled h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ t('dataStudio.agent.stop') }}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </Transition>
    </Teleport>

    <PaidGate feature="ai" class="h-full w-full">
      <div class="data-studio-workspace bg-chrome h-full min-h-0">
        <aside
          id="data-studio-conversations"
          class="bg-chrome min-w-0 overflow-hidden"
          :inert="!sidebarOpen"
          :aria-hidden="!sidebarOpen"
          :aria-label="t('dataStudio.history.sidebarLabel')"
        >
          <div class="conversation-history h-full w-[var(--conversation-sidebar-width)]">
            <SessionHistoryPanel
              ref="historyPanel"
              v-model:search-open="searchOpen"
              :search-input-id="searchInputId"
              :active-session-id="dataStudioStore.activeSessionId"
              @select="switchSession"
              @delete="pendingDeleteId = $event"
              @new-session="startNewSession"
              @focus-search-toggle="focusSearchToggle"
            />
          </div>
        </aside>

        <section
          class="conversation-pane bg-background flex flex-col min-h-0 min-w-0 overflow-hidden"
        >
          <ArchivedSessionBanner
            v-if="activeSession?.archived_at != null"
            :session-id="activeSession.id"
            :archived-at="activeSession.archived_at"
          />
          <!-- Chat Panel -->
          <div class="flex-1 min-h-0">
            <ChatPanel
              :messages="messages"
              :is-loading="isLoading"
              :error="error"
              :empty-hint="emptyHint"
              :input-placeholder="t('dataStudio.inputPlaceholder')"
              :session-id="activeSession?.id ?? null"
              :session-model-id="activeSession?.model_id"
              :read-only="isArchived"
              :context-settings="lastSettings"
              :stop-reason="stopReason"
              :stop-message="stopMessage"
              :progress="progress"
              feature="dataStudio"
              compact
              @send="sendMessage"
              @stop-loop="cancelSession"
              @confirm-tool-call="handleConfirmation"
              @model-change="onModelChange"
              @model-picker-open="syncAllProviderModels"
              @dismiss-error="dismissError"
            >
              <template #toolbar-left>
                <!-- Connected source chips -->
                <TransitionGroup name="chip-list">
                  <button
                    v-for="source in activeSessionSources"
                    :key="source.sourceId"
                    :disabled="isArchived"
                    class="source-chip"
                    :class="{ 'ui-pressable': !isArchived }"
                    :title="isArchived ? source.alias : t('dataStudio.modifySource.title')"
                    @click="openModifyModal(source.sourceId)"
                  >
                    <img
                      :src="getConnectionIcon(source.databaseType)"
                      class="shrink-0 h-3.5 w-3.5 object-contain"
                      :alt="source.databaseType"
                    >
                    <span class="source-chip-name">{{ source.alias }}</span>
                    <span v-if="!isArchived" class="source-chip-edit i-carbon-settings h-3.5 w-3.5" />
                  </button>
                </TransitionGroup>

                <!-- Add source dropdown -->
                <div v-if="!isArchived" ref="addSourcePickerRef" class="add-source-picker">
                  <button
                    class="icon-button-sm ui-pressable"
                    :aria-expanded="addSourceOpen"
                    :title="t('dataStudio.addSource.title')"
                    @click.stop="addSourceOpen = !addSourceOpen"
                  >
                    <span class="i-carbon-add-alt h-3.5 w-3.5" />
                  </button>

                  <Transition name="menu-rise">
                    <div v-if="addSourceOpen" class="add-source-menu" @click.stop>
                      <div class="add-source-menu-title">
                        {{ t('dataStudio.addSource.selectConnection') }}
                      </div>

                      <div class="add-source-search-wrap">
                        <span class="add-source-search-icon i-carbon-search h-3.5 w-3.5" />
                        <input
                          v-model="addSourceQuery"
                          class="add-source-search"
                          :placeholder="t('dataStudio.addSource.searchPlaceholder')"
                          autocomplete="off"
                        >
                      </div>

                      <div class="add-source-list">
                        <button
                          v-for="conn in filteredAddConnections"
                          :key="String(conn.id)"
                          class="add-source-item ui-pressable"
                          :class="{ 'add-source-item--selected': addSourceSelectedId === String(conn.id) }"
                          @click="selectAddConnection(conn)"
                        >
                          <div class="add-source-item-icon">
                            <img
                              :src="getConnectionIcon(conn.type)"
                              class="h-4 w-4 object-contain"
                              :alt="conn.type"
                            >
                          </div>
                          <div class="add-source-item-info">
                            <span class="add-source-item-name">{{ conn.name }}</span>
                            <span class="add-source-item-meta">{{ getConnectionMeta(conn) }}</span>
                          </div>
                          <span
                            v-if="addSourceSelectedId === String(conn.id)"
                            class="i-carbon-checkmark text-foreground ml-auto shrink-0 h-3.5 w-3.5"
                          />
                        </button>
                        <div v-if="filteredAddConnections.length === 0" class="add-source-empty">
                          {{ addSourceEmptyMessage }}
                        </div>
                      </div>

                      <div v-if="addSourceSelectedId" class="add-source-permissions">
                        <div class="add-source-permissions-header">
                          <span class="i-carbon-security h-3.5 w-3.5" />
                          <span class="text-xs font-semibold">
                            {{ t('dataStudio.modifySource.accessPermissions') }}
                          </span>
                        </div>
                        <div class="add-source-mode-row">
                          <button
                            class="mode-btn ui-pressable" :class="[addSourceMode === 'Ask' && 'mode-btn--active']"
                            @click="addSourceMode = 'Ask'"
                          >
                            <span class="i-carbon-locked h-3.5 w-3.5" />
                            <span>{{ t('aiPermissions.conversationReadOnly') }}</span>
                          </button>
                          <button
                            class="mode-btn ui-pressable" :class="[addSourceMode === 'Inherit' && 'mode-btn--active']"
                            @click="addSourceMode = 'Inherit'"
                          >
                            <span class="i-carbon-link h-3.5 w-3.5" />
                            <span>{{ t('dataStudio.modifySource.inheritTitle') }}</span>
                          </button>
                        </div>
                      </div>

                      <div v-if="sourceError" role="alert" class="text-xs text-destructive-text">
                        {{ sourceError }}
                      </div>
                      <div class="add-source-footer">
                        <button
                          class="add-source-connect-btn ui-pressable"
                          :disabled="!addSourceSelectedId || addingSource" :aria-busy="addingSource"
                          @click="confirmAddSource"
                        >
                          <span class="i-carbon-data-connected h-3.5 w-3.5" />
                          {{ t('dataStudio.addSource.connectSource') }}
                        </button>
                      </div>
                    </div>
                  </Transition>
                </div>

                <!-- Permission mode picker -->
                <div v-if="!isArchived" class="permission-picker">
                  <button
                    ref="permissionTrigger"
                    class="permission-trigger ui-pressable"
                    :disabled="activeSessionSources.length === 0"
                    :aria-expanded="permissionMenuOpen"
                    :title="t('dataStudio.modifySource.accessPermissions')"
                    @click.stop="togglePermissionMenu"
                  >
                    <span
                      class="permission-trigger-icon h-4 w-4"
                      :class="sessionPermissionsMode === 'Auto' ? 'i-carbon-unlocked' : 'i-carbon-locked'"
                    />
                    <span class="permission-trigger-label">
                      {{ sessionPermissionsMode === 'Auto' ? t('dataStudio.modifySource.modeFull') : t('dataStudio.modifySource.modeDefault') }}
                    </span>
                    <span class="permission-trigger-chevron i-carbon-chevron-down h-3.5 w-3.5" />
                  </button>
                  <Transition name="menu-rise">
                    <div v-show="permissionMenuOpen" class="permission-menu" :inert="!permissionMenuOpen">
                      <div class="permission-menu-title">
                        {{ t('dataStudio.modifySource.accessPermissions') }}
                      </div>
                      <button
                        class="permission-menu-item ui-pressable"
                        :class="{ 'permission-menu-item--active': sessionPermissionsMode === 'Ask' }"
                        @click="setAutoMode(false)"
                      >
                        <span class="permission-menu-icon i-carbon-locked h-3.5 w-3.5" />
                        <span class="permission-menu-label">
                          {{ t('dataStudio.modifySource.modeDefault') }}
                        </span>
                        <span
                          v-if="sessionPermissionsMode === 'Ask'"
                          class="permission-check i-carbon-checkmark h-3.5 w-3.5"
                        />
                      </button>
                      <button
                        class="permission-menu-item ui-pressable"
                        :class="{ 'permission-menu-item--active': sessionPermissionsMode === 'Auto' }"
                        @click="setAutoMode(true)"
                      >
                        <span class="permission-menu-icon i-carbon-unlocked h-3.5 w-3.5" />
                        <span class="permission-menu-label">
                          {{ t('dataStudio.modifySource.modeFull') }}
                        </span>
                        <span
                          v-if="sessionPermissionsMode === 'Auto'"
                          class="permission-check i-carbon-checkmark h-3.5 w-3.5"
                        />
                      </button>
                    </div>
                  </Transition>
                </div>
              </template>
            </ChatPanel>
          </div>
        </section>

        <!-- Modals -->
        <DeleteSessionDialog v-model="pendingDeleteId" />
        <ModifySourceModal v-if="selectedSource" v-model:open="showModifyModal" v-bind="selectedSource" />
      </div>
    </PaidGate>
  </div>
</template>

<style scoped>
.data-studio-workspace {
  display: grid;
  grid-template-columns: var(--workspace-sidebar-width) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  transition: grid-template-columns var(--workspace-sidebar-motion);
}

.conversation-history {
  transition: opacity var(--workspace-sidebar-motion);
}

.conversation-pane {
  border-left: 0.5px solid var(--workspace-divider);
  border-bottom-left-radius: var(--radius);
  transition: border-bottom-left-radius var(--workspace-sidebar-motion);
}

.data-studio-layout--collapsed .conversation-pane {
  border-left-width: 0;
  border-bottom-left-radius: 0;
}

@supports not (border-width: 0.5px) {
  .conversation-pane {
    border-left-width: 1px;
  }
}

.data-studio-layout--collapsed .conversation-history {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .data-studio-workspace,
  .conversation-history,
  .conversation-pane {
    transition: none;
  }
}

.data-studio-conversation {
  flex: 1;
  min-height: 0;
}

.data-studio-history {
  width: 288px;
  flex-shrink: 0;
  border-right: 1px solid hsl(var(--border));
  overflow-y: auto;
}

.icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: hsl(var(--muted-foreground));
  cursor: pointer;
  transition:
    background-color 150ms ease-out,
    color 150ms ease-out;
}

.icon-button:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.icon-button--active {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.icon-button-sm {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: hsl(var(--muted-foreground));
  cursor: pointer;
  transition:
    background-color 150ms ease-out,
    color 150ms ease-out;
}

.icon-button-sm:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.source-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  max-width: 112px;
  padding: 0 8px;
  border: 1px solid hsl(var(--border));
  border-radius: 9999px;
  background: hsl(var(--muted) / 0.5);
  color: hsl(var(--muted-foreground));
  font-size: var(--font-size-dense);
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 150ms ease-out,
    color 150ms ease-out,
    background-color 150ms ease-out;
}

.source-chip:disabled {
  cursor: default;
}

.source-chip:enabled:hover {
  border-color: hsl(var(--foreground) / 0.3);
  color: hsl(var(--foreground));
}

.source-chip-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.source-chip-edit {
  opacity: 0.5;
  flex-shrink: 0;
  transition: opacity 0.15s;
}

.source-chip:hover .source-chip-edit {
  opacity: 0.8;
}

.source-chip .source-chip-edit:hover {
  opacity: 1;
}

/* ── Add source ── */

.add-source-picker {
  position: relative;
}

.add-source-menu {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 0;
  z-index: 50;
  width: 288px;
  border: 1px solid hsl(var(--border));
  border-radius: 12px;
  background: hsl(var(--popover));
  box-shadow: 0 8px 24px hsl(0 0% 0% / 0.12);
  overflow: hidden;
}

.add-source-menu-title {
  padding: 10px 12px 6px;
  font-size: var(--font-size-dense);
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: hsl(var(--muted-foreground));
}

.add-source-search-wrap {
  position: relative;
  margin: 0 12px 8px;
}

.add-source-search-icon {
  position: absolute;
  left: 8px;
  top: 50%;
  transform: translateY(-50%);
  color: hsl(var(--muted-foreground));
  pointer-events: none;
}

.add-source-search {
  width: 100%;
  padding: 7px 10px 7px 28px;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  background: hsl(var(--background));
  color: hsl(var(--foreground));
  font-size: var(--font-size-body);
  outline: none;
}

.add-source-search:focus {
  border-color: hsl(var(--foreground) / 0.4);
}

.add-source-search::placeholder {
  color: hsl(var(--muted-foreground));
}

.add-source-list {
  max-height: 192px;
  overflow-y: auto;
}

.add-source-item {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  text-align: left;
  border-bottom: 1px solid hsl(var(--border) / 0.5);
  cursor: pointer;
  transition: background-color 0.12s;
}

.add-source-item:last-child {
  border-bottom: none;
}

.add-source-item:hover {
  background: hsl(var(--muted) / 0.5);
}

.add-source-item--selected {
  background: hsl(var(--muted) / 0.5);
}

.add-source-item-icon {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  background: hsl(var(--muted));
  flex-shrink: 0;
}

.add-source-item-icon .i-carbon-data-base {
  color: hsl(var(--muted-foreground));
}

.add-source-item-info {
  flex: 1;
  min-width: 0;
}

.add-source-item-name {
  display: block;
  font-size: var(--font-size-body);
  font-weight: 500;
  color: hsl(var(--foreground));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.add-source-item-meta {
  display: block;
  font-size: var(--font-size-caption);
  color: hsl(var(--muted-foreground));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.add-source-empty {
  font-size: var(--font-size-dense);
  color: hsl(var(--muted-foreground));
  padding: 16px;
  text-align: center;
}

.add-source-permissions {
  padding: 8px 12px;
  border-top: 1px solid hsl(var(--border));
}

.add-source-permissions-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  color: hsl(var(--muted-foreground));
}

.add-source-mode-row {
  display: flex;
  gap: 8px;
}

.mode-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid hsl(var(--border));
  border-radius: 8px;
  background: transparent;
  color: hsl(var(--muted-foreground));
  font-size: var(--font-size-dense);
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 120ms ease-out,
    background-color 120ms ease-out,
    color 120ms ease-out;
}

.mode-btn:hover {
  background: hsl(var(--muted) / 0.4);
}

.mode-btn--active {
  border-color: hsl(var(--primary) / 0.5);
  background: hsl(var(--primary) / 0.08);
  color: hsl(var(--foreground));
}

.add-source-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: 8px 12px;
  border-top: 1px solid hsl(var(--border));
  background: hsl(var(--muted) / 0.2);
}

.add-source-connect-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border: none;
  border-radius: 6px;
  background: hsl(var(--primary));
  color: hsl(var(--primary-foreground));
  font-size: var(--font-size-dense);
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s;
}

.add-source-connect-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.add-source-connect-btn:not(:disabled):hover {
  opacity: 0.9;
}

/* ── Permission picker ── */

.permission-picker {
  position: relative;
}

.permission-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid hsl(var(--border));
  border-radius: 9999px;
  background: hsl(var(--muted) / 0.5);
  color: hsl(var(--foreground));
  font-size: var(--font-size-dense);
  cursor: pointer;
  transition:
    background-color 150ms ease-out,
    color 150ms ease-out,
    border-color 150ms ease-out;
}

.permission-trigger:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.permission-trigger:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.permission-trigger:disabled:hover {
  background: hsl(var(--muted) / 0.5);
  color: hsl(var(--muted-foreground));
}

.permission-trigger-icon {
  flex-shrink: 0;
}

.permission-trigger-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 60px;
}

.permission-trigger-chevron {
  flex-shrink: 0;
  transition: transform 0.18s ease;
}

.permission-trigger[aria-expanded='true'] .permission-trigger-chevron {
  transform: rotate(180deg);
}

.permission-menu {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 0;
  z-index: 50;
  min-width: 160px;
  padding: 6px;
  border: 1px solid hsl(var(--border));
  border-radius: 10px;
  background: hsl(var(--popover));
  box-shadow: 0 8px 24px hsl(0 0% 0% / 0.12);
}

.permission-menu-title {
  padding: 4px 8px 6px;
  font-size: var(--font-size-caption);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: hsl(var(--muted-foreground));
}

.permission-menu-item {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: hsl(var(--foreground));
  font-size: var(--font-size-body);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s;
}

.permission-menu-item:hover {
  background: hsl(var(--muted) / 0.5);
}

.permission-menu-icon {
  color: hsl(var(--muted-foreground));
  flex-shrink: 0;
}

.permission-menu-item--active .permission-menu-icon {
  color: hsl(var(--primary-text));
}

.permission-menu-label {
  flex: 1;
}

.permission-check {
  color: hsl(var(--primary-text));
  flex-shrink: 0;
}

.menu-rise-enter-active {
  animation: menu-rise 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}
.menu-rise-leave-active {
  animation: menu-rise 0.14s cubic-bezier(0.16, 1, 0.3, 1) reverse;
}
@keyframes menu-rise {
  from { opacity: 0; transform: scale(0.93) translateY(6px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}

.title-swap-enter-active {
  transition: opacity 130ms cubic-bezier(0.22, 1, 0.36, 1);
}
.title-swap-leave-active {
  transition: opacity 85ms ease-out;
}
.title-swap-enter-from,
.title-swap-leave-to {
  opacity: 0;
}

.pin-pop-enter-active {
  transition:
    opacity 150ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
.pin-pop-leave-active {
  transition:
    opacity 110ms ease-out,
    transform 110ms ease-out;
}
.pin-pop-enter-from,
.pin-pop-leave-to {
  opacity: 0;
  transform: scale(0.75);
}

.fade-scale-enter-active {
  transition:
    opacity 140ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
}
.fade-scale-leave-active {
  transition:
    opacity 100ms ease-out,
    transform 100ms ease-out;
}
.fade-scale-enter-from,
.fade-scale-leave-to {
  opacity: 0;
  transform: scale(0.9);
}

.chip-list-enter-active {
  transition:
    opacity 150ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
.chip-list-leave-active {
  transition:
    opacity 110ms ease-out,
    transform 110ms ease-out;
}
.chip-list-enter-from,
.chip-list-leave-to {
  opacity: 0;
  transform: scale(0.92);
}

@media (prefers-reduced-motion: reduce) {
  .icon-button,
  .icon-button-sm,
  .source-chip,
  .source-chip-edit,
  .add-source-item,
  .mode-btn,
  .add-source-connect-btn,
  .permission-trigger,
  .permission-trigger-chevron,
  .permission-menu-item,
  .title-swap-enter-active,
  .title-swap-leave-active,
  .pin-pop-enter-active,
  .pin-pop-leave-active,
  .fade-scale-enter-active,
  .fade-scale-leave-active,
  .chip-list-enter-active,
  .chip-list-leave-active {
    transition: none;
  }

  .menu-rise-enter-active,
  .menu-rise-leave-active {
    animation: none;
  }
}
</style>
