<script setup lang="ts">
import type { ChatTurnItem } from '@/common'
import type { AgentToolCall, SessionProgress } from '@/store/dataStudioStore'
import type { ChatMessage } from '@/types/chat'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  extractChatTurns,
  findActiveTurnFromOffsets,
  loadBookmarkedTurnIds,
  saveBookmarkedTurnIds,
  toggleBookmarkedTurnId,
} from '@/common'
import AgentMessageBubble from '@/components/agent-message-bubble.vue'
import { ToolPermissionReview } from '@/components/ai-permissions'
import ChatHistoryMinimap from '@/components/chat-history-minimap.vue'
import ContextIndicator from '@/components/context-indicator.vue'
import ModelPicker from '@/components/model-picker.vue'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { toast } from '@/composables/useNotifications'
import { useAppStore } from '@/store'
import ToolConfirmationCard from '@/views/data-studio/components/tool-confirmation-card.vue'

const props = withDefaults(
  defineProps<{
    messages: ChatMessage[]
    isLoading: boolean
    error?: string
    emptyHint?: string
    inputPlaceholder?: string
    sessionId?: string | null
    contextSettings?: Record<string, unknown> | null
    progress?: SessionProgress | null
    stopReason?: string | null
    stopMessage?: string | null
    feature?: string
    compact?: boolean
    showModelPicker?: boolean
    readOnly?: boolean
    sessionModelId?: string
  }>(),
  {
    error: undefined,
    emptyHint: undefined,
    inputPlaceholder: undefined,
    sessionId: null,
    contextSettings: null,
    progress: null,
    stopReason: null,
    stopMessage: null,
    feature: 'dataStudio',
    compact: false,
    showModelPicker: true,
    readOnly: false,
    sessionModelId: '',
  },
)

const emit = defineEmits<{
  send: [message: string]
  stopLoop: []
  confirmToolCall: [msgId: string, event: { toolCallId: string, action: 'allow_once' | 'allow_always' | 'deny' | 'deny_always' | 'cancel' }]
  modelChange: [modelId: string]
  modelPickerOpen: []
  dismissError: []
}>()

const { t } = useI18n()
const appStore = useAppStore()
const { llmSettings } = storeToRefs(appStore)

const inputText = ref('')
const scrollAreaRef = ref<{ viewportElement: HTMLElement | null } | null>(null)
const reviewingTool = ref<AgentToolCall | null>(null)
const recoveryBusy = computed(() => props.readOnly || props.isLoading || (props.progress?.phase === 'preparing' && !props.error))
const retryToolCall = (tool: AgentToolCall) => {
  if (recoveryBusy.value)
    return
  emit('send', t('dataStudio.agent.message.retryPrompt', {
    tool: tool.toolName,
    args: JSON.stringify(tool.args, null, 2),
  }))
  forceScrollToBottom()
}
const currentTurnStart = computed(() => props.messages.reduce((index, message, current) => message.role === 'user'
  ? current
  : index, -1))
const awaitingDecision = computed(() => {
  if (props.isLoading)
    return false
  return props.messages.slice(currentTurnStart.value + 1).some(message => message.toolCalls?.some(call => call.status === 'denied' && call.denial?.kind !== 'user'))
})

// ── Smart scroll ──────────────────────────────────────────────────────

const STICKY_THRESHOLD_PX = 32
const stickToBottom = ref(true)

const chatTurns = computed(() => extractChatTurns(props.messages))
const showHistoryMinimap = computed(() => props.feature === 'dataStudio' && chatTurns.value.length >= 2)
const activeTurnIndex = ref(-1)
const bookmarkedTurnIds = ref<string[]>([])

const bookmarkStorageKey = computed(() =>
  props.sessionId
    ? `sqlkit:chat-bookmarks:${props.sessionId}`
    : null,
)

const reloadBookmarks = () => {
  bookmarkedTurnIds.value = bookmarkStorageKey.value
    ? loadBookmarkedTurnIds(bookmarkStorageKey.value)
    : []
}

const handleToggleBookmark = (turnId: string) => {
  const updated = toggleBookmarkedTurnId(bookmarkedTurnIds.value, turnId)
  bookmarkedTurnIds.value = updated
  if (bookmarkStorageKey.value)
    saveBookmarkedTurnIds(bookmarkStorageKey.value, updated)
}

const getViewport = (): HTMLElement | null => scrollAreaRef.value?.viewportElement ?? null

function isNearBottom(el: HTMLElement): boolean {
  const distance = el.scrollHeight - (el.scrollTop + el.clientHeight)
  return distance <= STICKY_THRESHOLD_PX
}

const syncActiveTurnFromViewport = (el: HTMLElement) => {
  if (chatTurns.value.length === 0) {
    activeTurnIndex.value = -1
    return
  }
  if (isNearBottom(el)) {
    activeTurnIndex.value = chatTurns.value.length - 1
    return
  }
  const viewportRect = el.getBoundingClientRect()
  const turnElements = Array.from(el.querySelectorAll<HTMLElement>('[data-turn-id]'))
  const offsets = turnElements.map(node => node.getBoundingClientRect().top - viewportRect.top + el.scrollTop)
  activeTurnIndex.value = findActiveTurnFromOffsets(offsets, el.scrollTop, 72)
}

const handleJumpToTurn = (turn: ChatTurnItem) => {
  const el = getViewport()
  if (!el)
    return
  const target = Array.from(el.querySelectorAll<HTMLElement>('[data-turn-id]')).find(
    node => node.dataset.turnId === turn.id,
  )
  if (!target)
    return
  stickToBottom.value = false
  activeTurnIndex.value = turn.turnIndex
  const targetTop = Math.max(0, target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 16)
  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (typeof el.scrollTo === 'function') {
    el.scrollTo({
      top: targetTop,
      behavior: reduceMotion ? 'auto' : 'smooth',
    })
  }
  else {
    el.scrollTop = targetTop
  }
}

let scrollRafId = 0

function scrollToBottomForce() {
  if (!stickToBottom.value)
    return
  if (scrollRafId)
    cancelAnimationFrame(scrollRafId)
  scrollRafId = requestAnimationFrame(() => {
    scrollRafId = 0
    if (!stickToBottom.value)
      return
    const el = getViewport()
    if (!el)
      return
    el.scrollTop = el.scrollHeight
    if (chatTurns.value.length > 0)
      activeTurnIndex.value = chatTurns.value.length - 1
  })
}

function scrollToBottomBatched() {
  if (!stickToBottom.value || scrollRafId)
    return
  scrollRafId = requestAnimationFrame(() => {
    scrollRafId = 0
    const el = getViewport()
    if (!el)
      return
    el.scrollTop = el.scrollHeight
    if (chatTurns.value.length > 0)
      activeTurnIndex.value = chatTurns.value.length - 1
  })
}

function forceScrollToBottom() {
  stickToBottom.value = true
  if (scrollRafId)
    cancelAnimationFrame(scrollRafId)
  scrollRafId = 0
  const el = getViewport()
  if (el)
    el.scrollTop = el.scrollHeight
  activeTurnIndex.value = chatTurns.value.length > 0
    ? chatTurns.value.length - 1
    : -1
}

function handleViewportScroll() {
  const el = getViewport()
  if (!el)
    return
  stickToBottom.value = isNearBottom(el)
  syncActiveTurnFromViewport(el)
}

watch(() => props.sessionId, () => {
  reviewingTool.value = null
  reloadBookmarks()
  forceScrollToBottom()
}, { flush: 'post', immediate: true })

watch(
  () => chatTurns.value.length,
  (count) => {
    if (count === 0)
      activeTurnIndex.value = -1
    else if (stickToBottom.value || activeTurnIndex.value < 0 || activeTurnIndex.value >= count)
      activeTurnIndex.value = count - 1
  },
  { immediate: true },
)

watch(
  () => props.messages.length,
  () => requestAnimationFrame(() => scrollToBottomForce()),
)

watch(
  () => {
    const msgs = props.messages
    if (msgs.length === 0)
      return ''
    const last = msgs[msgs.length - 1]
    return `${last.content?.length ?? 0}:${(last as any).thinking?.length ?? 0}:${(last as any).toolCalls?.length ?? 0}`
  },
  () => scrollToBottomBatched(),
)

// ── Model picker ──────────────────────────────────────────────────────

const iterationIndexMap = computed<Record<string, number>>(() => {
  let count = 0
  return props.messages.reduce<Record<string, number>>((acc, msg) => {
    if (msg.role === 'assistant' && (msg as any).toolCalls?.length) {
      acc[msg.id] = count++
    }
    return acc
  }, {})
})

const modelGroups = computed(() =>
  llmSettings.value.providers
    .filter(provider => provider.enabled && (provider.models ?? []).length > 0)
    .map(provider => ({
      id: provider.id,
      label: provider.name,
      models: (provider.models ?? []).map(modelId => ({
        id: `${provider.id}::${modelId}`,
        label: modelId,
        providerConfigId: provider.id,
      })),
    })),
)

const featureRoute = computed(() =>
  props.feature === 'sidebarAssistant'
    ? llmSettings.value.models.sidebarAssistant
    : llmSettings.value.models.dataStudio,
)

const selectedModelId = computed(() => props.sessionModelId || featureRoute.value.selectedModelId || undefined)
const recentModelIds = computed(() => (selectedModelId.value
  ? [selectedModelId.value]
  : []))

// ── Input ─────────────────────────────────────────────────────────────

function sendMessage() {
  if (props.readOnly)
    return
  const text = inputText.value.trim()
  if (!text || props.isLoading)
    return
  emit('send', text)
  inputText.value = ''
  forceScrollToBottom()
}

function onEnterKeydown(e: KeyboardEvent) {
  // Ignore Enter used to confirm an IME candidate (e.g. Chinese/Japanese
  // input methods) — keyCode 229 covers older Safari/WebKit during composition.
  if (e.isComposing || e.keyCode === 229)
    return
  e.preventDefault()
  sendMessage()
}

function handleContinue() {
  if (props.readOnly || props.isLoading)
    return
  emit('send', 'continue')
}

const canSend = computed(() => !props.readOnly && inputText.value.trim().length > 0 && !props.isLoading)

// ── Model change ──────────────────────────────────────────────────────

async function onModelChange(modelId: string) {
  emit('modelChange', modelId)
  await appStore.setFeatureModelRoute(props.feature as 'sidebarAssistant' | 'dataStudio', {
    selectedModelId: modelId,
    useRecommendedModel: false,
  })
  const ok = await appStore.verifyModelAvailability(modelId)
  if (!ok)
    toast.warning(t('dataStudio.modelUnavailable') || 'Selected model is not available')
}

function onModelPickerOpen() {
  emit('modelPickerOpen')
  llmSettings.value.providers
    .filter(p => p.enabled)
    .forEach(p => appStore.syncProviderModels(p.id).catch(() => {}))
}

// ── Lifecycle ─────────────────────────────────────────────────────────

onMounted(async () => {
  await nextTick()
  const el = getViewport()
  el?.addEventListener('scroll', handleViewportScroll, { passive: true })
  forceScrollToBottom()
})

onBeforeUnmount(() => {
  const el = getViewport()
  el?.removeEventListener('scroll', handleViewportScroll)
  if (scrollRafId)
    cancelAnimationFrame(scrollRafId)
})

// ── Status helpers ────────────────────────────────────────────────────
</script>

<template>
  <div
    class="chat-panel"
    :class="{
      'chat-panel--data-studio': feature === 'dataStudio',
      'chat-panel--has-minimap': showHistoryMinimap,
    }"
  >
    <!-- Header slot -->
    <div v-if="$slots.header" class="shrink-0">
      <slot name="header" />
    </div>

    <!-- Messages area -->
    <div class="chat-messages-stage">
      <ChatHistoryMinimap
        v-if="showHistoryMinimap"
        class="chat-panel-minimap"
        :turns="chatTurns"
        :active-turn-index="activeTurnIndex"
        :bookmarked-ids="bookmarkedTurnIds"
        @jump="handleJumpToTurn"
        @toggle-bookmark="handleToggleBookmark"
      />

      <ScrollArea ref="scrollAreaRef" class="h-full">
        <!-- Empty state -->
        <div v-if="messages.length === 0 && !isLoading" class="px-4 text-center flex flex-col h-full items-center justify-center">
          <div class="i-carbon-ibm-watsonx-assistant text-muted-foreground mb-4 h-16 w-16" />
          <p class="text-sm text-muted-foreground max-w-xs">
            <slot name="empty">
              {{ emptyHint || t('dataStudio.agent.emptyState') }}
            </slot>
          </p>
        </div>

        <div v-else class="chat-thread-column chat-thread-messages">
          <!-- Message bubbles -->
          <AgentMessageBubble
            v-for="(msg, index) in messages"
            :key="msg.id"
            :data-turn-id="msg.role === 'user' || (msg.role as string) === 'USER' ? msg.id : undefined"
            :message="msg"
            :iteration-index="iterationIndexMap[msg.id]"
            :can-retry="!recoveryBusy"
            :historical="index < currentTurnStart"
            @review-permissions="reviewingTool = $event"
            @retry-tool-call="retryToolCall"
          />

          <!-- Tool confirmation cards -->
          <div v-for="msg in readOnly ? [] : messages" :key="`conf-${msg.id}`">
            <ToolConfirmationCard
              v-for="tc in ((msg as any).toolCalls?.filter((tc: any) => tc.requiresConfirmation && tc.status === 'pending') ?? [])"
              :key="tc.id"
              :tool-call="tc"
              @confirm="emit('confirmToolCall', msg.id, $event)"
            />
          </div>

          <!-- Error banner -->
          <div v-if="error" class="text-sm text-destructive-text mb-2 p-3 border border-destructive/20 rounded-lg bg-destructive/10 flex gap-2 items-start">
            <span class="i-carbon-warning mt-0.5 shrink-0 h-4 w-4" />
            <span class="flex-1 min-w-0">{{ error }}</span>
            <button
              class="text-destructive-text p-0.5 rounded shrink-0 transition-colors hover:text-destructive-text"
              @click="emit('dismissError')"
            >
              <span class="i-carbon-close h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </ScrollArea>
    </div>

    <!-- Stop banner -->
    <div v-if="!readOnly && stopReason && stopMessage" class="chat-thread-column mb-2">
      <div class="p-3 border rounded-xl flex gap-2 items-center justify-between" style="border-color: hsl(38 92% 50% / 0.35); background: hsl(38 92% 50% / 0.08);">
        <div class="flex gap-2 items-start">
          <span class="i-carbon-pause-filled shrink-0 h-4 w-4" style="color: hsl(38 92% 50%);" />
          <div class="flex flex-col gap-0.5">
            <span class="text-xs font-medium">{{ stopMessage }}</span>
          </div>
        </div>
        <div class="flex shrink-0 gap-1.5">
          <button
            class="text-xs font-semibold px-2.5 py-1 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            style="border: 1px solid transparent; background: transparent; color: hsl(var(--muted-foreground));"
            :disabled="isLoading"
            @click="emit('stopLoop')"
          >
            {{ t('dataStudio.agent.stop') }}
          </button>
          <button
            class="text-xs font-semibold px-2.5 py-1 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            style="border: 1px solid hsl(38 92% 50% / 0.5); background: hsl(38 92% 50% / 0.15);"
            :disabled="isLoading"
            @click="handleContinue"
          >
            {{ t('dataStudio.agent.continue') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Input area -->
    <div class="chat-input-area">
      <div class="chat-thread-column">
        <p v-if="!readOnly && awaitingDecision" role="status" class="text-xs text-warning mb-2 px-1 flex gap-2 items-center">
          <span aria-hidden="true" class="i-carbon-pause shrink-0 h-4 w-4" />
          {{ t('dataStudio.agent.message.awaitingPermissionDecision') }}
        </p>
        <div v-if="!readOnly && stopReason && stopMessage" class="loop-stopped-banner" role="status">
          <div class="loop-stopped-banner__body">
            <span class="loop-stopped-banner__icon i-carbon-pause-filled" />
            <div class="loop-stopped-banner__texts">
              <span class="loop-stopped-banner__message">{{ stopMessage }}</span>
            </div>
          </div>
          <div class="loop-stopped-banner__actions">
            <button
              class="loop-stopped-banner__action loop-stopped-banner__action--secondary"
              type="button"
              :disabled="isLoading"
              @click="emit('stopLoop')"
            >
              {{ t('dataStudio.agent.stop') }}
            </button>
            <button
              class="loop-stopped-banner__action loop-stopped-banner__action--primary"
              type="button"
              :disabled="isLoading"
              @click="handleContinue"
            >
              {{ t('dataStudio.agent.continue') }}
            </button>
          </div>
        </div>

        <div class="chat-input-wrapper">
          <textarea
            v-model="inputText"
            class="chat-textarea"
            rows="3"
            :placeholder="readOnly ? t('dataStudio.history.archivedInputPlaceholder') : inputPlaceholder || t('dataStudio.inputPlaceholder')"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            data-form-type="other"
            :disabled="readOnly || isLoading"
            @keydown.enter.exact="onEnterKeydown"
          />

          <div class="chat-toolbar">
            <div class="toolbar-left">
              <slot name="toolbar-left" />
            </div>

            <div class="toolbar-center">
              <ContextIndicator
                :session-id="sessionId"
                :settings="contextSettings ?? null"
                :read-only="readOnly"
              />
              <ModelPicker
                v-if="showModelPicker && !readOnly"
                :groups="modelGroups"
                :model-value="selectedModelId"
                :recent-model-ids="recentModelIds"
                :compact="compact"
                @open="onModelPickerOpen"
                @update:model-value="onModelChange"
              />
            </div>

            <button
              class="send-button"
              :class="{ 'send-button--stop': isLoading }"
              :disabled="readOnly || (!canSend && !isLoading)"
              @click="isLoading ? emit('stopLoop') : sendMessage()"
            >
              <Spinner v-if="isLoading" size="sm" />
              <span v-else class="i-carbon-arrow-up h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
    <ToolPermissionReview
      v-if="!readOnly && reviewingTool && sessionId"
      :key="reviewingTool.id"
      :open="true"
      :denial="reviewingTool.denial ?? { kind: 'permission', source: 'unknown', message: reviewingTool.result ?? '' }"
      :tool-name="reviewingTool.toolName"
      :session-id="sessionId"
      @update:open="!$event && (reviewingTool = null)"
    />
  </div>
</template>

<style scoped>
.chat-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  container-type: inline-size;
  container-name: chat-panel;
}

.chat-messages-stage {
  position: relative;
  flex: 1;
  min-height: 0;
}

.chat-thread-column {
  width: 100%;
  max-width: 780px;
  margin-inline: auto;
  padding-inline: 12px;
}

.chat-thread-messages {
  padding-top: 16px;
  padding-bottom: 20px;
}

.chat-input-area {
  padding: 8px 0 12px;
  position: relative;
}

@container chat-panel (max-width: 639px) {
  .chat-panel-minimap {
    display: none;
  }
}

@container chat-panel (min-width: 640px) {
  .chat-thread-column {
    padding-inline: 24px;
  }

  .chat-panel--has-minimap .chat-thread-column {
    padding-left: 48px;
    padding-right: 24px;
  }

  .chat-input-area {
    padding: 8px 0 16px;
  }
}

@container chat-panel (min-width: 880px) {
  .chat-panel--has-minimap .chat-thread-column {
    padding-inline: 24px;
  }
}

@supports (width: 1cqw) {
  .chat-panel--data-studio .chat-thread-column {
    --thread-gutter: clamp(12px, calc(12px + (100cqw - 576px) * 0.1875), 24px);
    padding-inline: var(--thread-gutter);
  }

  .chat-panel--data-studio.chat-panel--has-minimap .chat-thread-column {
    --minimap-gutter: clamp(
      0px,
      min(calc((100cqw - 576px) * 0.375), calc((880px - 100cqw) * 0.375)),
      24px
    );
    padding-inline-start: calc(var(--thread-gutter) + var(--minimap-gutter));
  }

  .chat-panel--data-studio .chat-input-area {
    padding-bottom: clamp(12px, calc(12px + (100cqw - 576px) * 0.0625), 16px);
  }
}

.chat-input-wrapper {
  display: flex;
  flex-direction: column;
  border: 1px solid hsl(var(--border));
  border-radius: 12px;
  background: hsl(var(--background));
}

.chat-textarea {
  width: 100%;
  min-height: 60px;
  padding: 8px 10px;
  border: none;
  outline: none;
  background: transparent;
  color: hsl(var(--foreground));
  font-size: var(--font-size-body);
  resize: none;
  line-height: 1.5;
}

.chat-textarea:focus {
  outline: none;
}

.chat-textarea:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.chat-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  height: 36px;
  border-top: 1px solid hsl(var(--border));
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 4px;
}

.toolbar-center {
  flex: 1;
  display: flex;
  justify-content: flex-end;
}

.send-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: hsl(var(--foreground));
  color: hsl(var(--background));
  border: none;
  cursor: pointer;
  transition: opacity 0.2s;
  flex-shrink: 0;
}

.send-button:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.send-button--stop {
  background: hsl(var(--destructive));
  color: hsl(var(--destructive-foreground));
}

.loop-stopped-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid hsl(38 92% 50% / 0.35);
  background: hsl(38 92% 50% / 0.08);
  color: hsl(var(--foreground));
}

.loop-stopped-banner__body {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex: 1 1 auto;
}

.loop-stopped-banner__texts {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.loop-stopped-banner__icon {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  margin-top: 1px;
  color: hsl(38 92% 50%);
}

.loop-stopped-banner__message {
  font-size: var(--font-size-body);
  font-weight: 500;
  line-height: 1.4;
}

.loop-stopped-banner__hint {
  font-size: var(--font-size-dense);
  color: hsl(var(--muted-foreground));
  line-height: 1.4;
}

.loop-stopped-banner__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.loop-stopped-banner__action {
  padding: 4px 10px;
  font-size: var(--font-size-dense);
  font-weight: 600;
  border-radius: 6px;
  cursor: pointer;
  transition:
    background-color 150ms ease-out,
    border-color 150ms ease-out,
    color 150ms ease-out;
}

.loop-stopped-banner__action--primary {
  border: 1px solid hsl(38 92% 50% / 0.5);
  background: hsl(38 92% 50% / 0.15);
  color: hsl(var(--foreground));
}

.loop-stopped-banner__action--primary:hover:not(:disabled) {
  background: hsl(38 92% 50% / 0.25);
}

.loop-stopped-banner__action--secondary {
  border: 1px solid transparent;
  background: transparent;
  color: hsl(var(--muted-foreground));
}

.loop-stopped-banner__action--secondary:hover:not(:disabled) {
  background: hsl(var(--secondary));
  color: hsl(var(--foreground));
}

.loop-stopped-banner__action:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
