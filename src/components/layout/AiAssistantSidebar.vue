<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import ChatPanel from '@/components/chat-panel.vue'
// NOTE: without this import the <PaidGate> tag resolves to an unknown element
import { PaidGate } from '@/components/upgrade'
import { toast } from '@/composables/useNotifications'
import { useSidebarChatAgent } from '@/composables/useSidebarChatAgent'
import { useDataStudioStore } from '@/store/dataStudioStore'
import ArchivedSessionBanner from '@/views/data-studio/components/archived-session-banner.vue'
import DeleteSessionDialog from '@/views/data-studio/components/delete-session-dialog.vue'
import SessionHistoryPanel from '@/views/data-studio/components/session-history-panel.vue'

const { t } = useI18n()
const route = useRoute()
const dataStudioStore = useDataStudioStore()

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

watch(() => route.fullPath, () => {
  historyPanelOpen.value = false
})

onMounted(async () => {
  await dataStudioStore.loadSessions()
  await initContextSettings()
})
</script>

<template>
  <div class="ai-assistant-resizable">
    <!-- Header actions render in the utility pane title bar -->
    <Teleport to="#app-pane-header-actions" defer>
      <button
        class="header-icon-btn ui-pressable"
        :title="t('dataStudio.history.newSession')"
        :aria-label="t('dataStudio.history.newSession')"
        @click="handleNewSession"
      >
        <span class="i-carbon-add h-3.5 w-3.5" />
      </button>
      <button
        class="header-icon-btn ui-pressable"
        :class="{ 'header-icon-btn--active': historyPanelOpen }"
        :title="t('dataStudio.history.title')"
        :aria-label="t('dataStudio.history.title')"
        :aria-pressed="historyPanelOpen"
        @click="historyPanelOpen = !historyPanelOpen"
      >
        <span class="i-carbon-time h-3.5 w-3.5" />
      </button>
      <button
        v-if="messages.length && !isLoading && dataStudioStore.activeSidebarSession?.archived_at == null"
        class="header-icon-btn ui-pressable"
        :title="t('dataStudio.agent.clearChat')"
        :aria-label="t('dataStudio.agent.clearChat')"
        @click="handleClearChat"
      >
        <span class="i-carbon-trash-can h-3.5 w-3.5" />
      </button>
    </Teleport>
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
        />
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
  transition:
    background-color 150ms ease-out,
    color 150ms ease-out;
}

.header-icon-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 1px hsl(var(--ring));
}

.header-icon-btn:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.header-icon-btn--active {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

@media (prefers-reduced-motion: reduce) {
  .history-slide-enter-active,
  .history-slide-leave-active,
  .header-icon-btn {
    transition: none;
  }
}
</style>
