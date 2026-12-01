<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ChatPanel from '@/components/chat-panel.vue'
import { ResizeHandle } from '@/components/ui/resize-handle'
// NOTE: without this import the <PaidGate> tag resolves to an unknown element
import { PaidGate } from '@/components/upgrade'
import { toast } from '@/composables/useNotifications'
import { useSidebarChatAgent } from '@/composables/useSidebarChatAgent'
import { useDataStudioStore } from '@/store/dataStudioStore'
import ArchivedSessionBanner from '@/views/data-studio/components/archived-session-banner.vue'
import DeleteSessionDialog from '@/views/data-studio/components/delete-session-dialog.vue'
import SessionHistoryPanel from '@/views/data-studio/components/session-history-panel.vue'

const emit = defineEmits<{
  close: []
}>()

const { t } = useI18n()
const dataStudioStore = useDataStudioStore()

const MIN_WIDTH = 320
const MAX_WIDTH = 600
const DEFAULT_WIDTH = 420

const {
  isLoading,
  error,
  messages,
  sendMessage,
  handleConfirmation: rawHandleConfirmation,
  clearChat,
  dismissError,
  activeSession,
  lastSettings,
  initContextSettings,
  cancelSession,
  stopReason,
  stopMessage,
  progress,
} = useSidebarChatAgent()

function handleConfirmation(msgId: string, event: { toolCallId: string, action: 'allow_once' | 'allow_always' | 'deny' | 'deny_always' | 'cancel' }) {
  rawHandleConfirmation(msgId, event.toolCallId, event.action)
}

const currentWidth = ref(DEFAULT_WIDTH)
const historyPanelOpen = ref(false)
const pendingDeleteId = ref<string>()

function switchSession(sessionId: string) {
  dataStudioStore.sidebarSessionId = sessionId
  historyPanelOpen.value = false
}

function handleNewSession() {
  dataStudioStore.sidebarSessionId = undefined
  historyPanelOpen.value = false
}

const handleClearChat = async () => {
  try {
    await clearChat()
  }
  catch (error) {
    toast.error(t('dataStudio.history.updateFailed'), {
      description: String(error),
    })
  }
}

function handleClose() {
  emit('close')
}

function onModelChange(modelId: string) {
  const sess = dataStudioStore.activeSidebarSession
  if (sess?.id) {
    dataStudioStore.setSessionModelId(sess.id, modelId)
  }
}

watch([
  () => dataStudioStore.sidebarSessionId,
  () => dataStudioStore.activeSidebarSession?.model_id,
], () => {
  void initContextSettings(true)
})

onMounted(async () => {
  await dataStudioStore.loadSessions()
  await initContextSettings()
})
</script>

<template>
  <div class="ai-assistant-resizable" :style="{ width: `${currentWidth}px` }">
    <ResizeHandle
      v-model="currentWidth"
      :label="t('common.resize.assistant')"
      grow="left"
      :min="MIN_WIDTH"
      :max="MAX_WIDTH"
      :initial="DEFAULT_WIDTH"
      class="inset-y-0 left-0 absolute z-10"
    />

    <PaidGate feature="ai" compact class="h-full w-full">
      <!-- Session history slide-over -->
      <transition name="history-slide">
        <div v-if="historyPanelOpen" class="ai-assistant-history-overlay">
          <SessionHistoryPanel
            mode="overlay"
            :active-session-id="dataStudioStore.sidebarSessionId"
            @select="switchSession"
            @delete="pendingDeleteId = $event"
            @new-session="handleNewSession"
            @close="historyPanelOpen = false"
          />
        </div>
      </transition>

      <div class="flex flex-col h-full min-h-0">
        <ArchivedSessionBanner
          v-if="dataStudioStore.activeSidebarSession?.archived_at != null"
          :session-id="dataStudioStore.activeSidebarSession.id"
          :archived-at="dataStudioStore.activeSidebarSession.archived_at"
        />
        <ChatPanel
          class="flex-1 min-h-0"
          :messages="messages"
          :is-loading="isLoading"
          :error="error"
          :empty-hint="t('dataStudio.agent.emptyState')"
          :input-placeholder="t('dataStudio.inputPlaceholder')"
          :session-id="activeSession?.id ?? null"
          :session-model-id="dataStudioStore.activeSidebarSession?.model_id"
          :read-only="dataStudioStore.activeSidebarSession?.archived_at != null"
          :context-settings="lastSettings"
          :stop-reason="stopReason"
          :stop-message="stopMessage"
          :progress="progress"
          feature="sidebarAssistant"
          compact
          @send="sendMessage"
          @stop-loop="cancelSession"
          @confirm-tool-call="handleConfirmation"
          @model-change="onModelChange"
          @dismiss-error="dismissError"
        >
          <template #header>
            <div class="header-row">
              <span class="header-title">
                {{ $t('aside.aiAssistant') }}
              </span>
              <div class="header-actions">
                <button
                  class="header-icon-btn"
                  :title="t('dataStudio.history.newSession')"
                  @click="handleNewSession"
                >
                  <span class="i-carbon-add h-3.5 w-3.5" />
                </button>
                <button
                  class="header-icon-btn"
                  :class="{ 'header-icon-btn--active': historyPanelOpen }"
                  :title="t('dataStudio.history.title')"
                  @click="historyPanelOpen = !historyPanelOpen"
                >
                  <span class="i-carbon-time h-3.5 w-3.5" />
                </button>
                <button
                  v-if="messages.length && !isLoading && dataStudioStore.activeSidebarSession?.archived_at == null"
                  class="header-icon-btn"
                  :title="t('dataStudio.agent.clearChat')"
                  @click="handleClearChat"
                >
                  <span class="i-carbon-trash-can h-3.5 w-3.5" />
                </button>
                <button
                  class="header-icon-btn header-icon-btn--close"
                  :title="t('common.buttons.close')"
                  @click="handleClose"
                >
                  <span class="i-carbon-close h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </template>
        </ChatPanel>
      </div>
      <DeleteSessionDialog v-model="pendingDeleteId" />
    </PaidGate>
  </div>
</template>

<style scoped>
.ai-assistant-resizable {
  height: 100%;
  display: flex;
  flex-direction: column;
  border-left: 1px solid hsl(var(--border));
  position: relative;
  background: hsl(var(--background));
}

.ai-assistant-history-overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  background: hsl(var(--background));
  display: flex;
  flex-direction: column;
}

.history-slide-enter-active,
.history-slide-leave-active {
  transition:
    transform 0.2s cubic-bezier(0.16, 1, 0.3, 1),
    opacity 0.2s ease;
}

.history-slide-enter-from,
.history-slide-leave-to {
  transform: translateX(100%);
  opacity: 0;
}

.header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 12px 12px 16px;
  border-bottom: 1px solid hsl(var(--border));
}

.header-title {
  font-size: var(--font-size-title);
  font-weight: 700;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.header-icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: hsl(var(--muted-foreground));
  cursor: pointer;
  transition: all 0.15s;
}

.header-icon-btn:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.header-icon-btn--active {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.header-icon-btn--close {
  margin-left: 4px;
}
</style>
