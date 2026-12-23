<script setup lang="ts">
import type { Directive } from 'vue'
import type { AgentToolCall } from '@/store/dataStudioStore'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MarkdownRender from '@/components/markdown-render.vue'
import { Button } from '@/components/ui/button'
import { useConnectionStore } from '@/store/connectionStore'
import { useDataStudioStore } from '@/store/dataStudioStore'

const props = defineProps<{
  message: any
  iterationIndex?: number
  canRetry?: boolean
  historical?: boolean
}>()
const emit = defineEmits<{
  reviewPermissions: [toolCall: AgentToolCall]
  retryToolCall: [toolCall: AgentToolCall]
}>()
const { t } = useI18n()
const dataStudioStore = useDataStudioStore()
const connectionStore = useConnectionStore()

const connectionLabel = (call: AgentToolCall) => {
  const id = call.denial?.connectionId
  if (id)
    return connectionStore.getConnectionById(id)?.name ?? id
  return typeof call.args.connection_id === 'string'
    ? call.args.connection_id
    : ''
}
const outcomeTitle = (call: AgentToolCall) => {
  if (call.denial?.kind === 'unavailable')
    return t('dataStudio.agent.message.unavailableNotice')
  const key = call.status === 'denied'
    ? call.denial?.kind === 'user'
      ? 'rejectedNotice'
      : props.historical ? 'historicalBlockedNotice' : 'blockedNotice'
    : call.status === 'interrupted'
      ? 'interruptedNotice'
      : 'toolError'
  return t(`dataStudio.agent.message.${key}`)
}

const summaryOpen = ref(false)

const STICK_THRESHOLD_PX = 24
const stickState = new WeakMap<HTMLElement, { stick: boolean, handler: () => void }>()

function isNearBottom(el: HTMLElement) {
  return el.scrollHeight - (el.scrollTop + el.clientHeight) <= STICK_THRESHOLD_PX
}

const vAutoStick: Directive<HTMLElement> = {
  mounted(el) {
    const handler = () => {
      const state = stickState.get(el)
      if (state)
        state.stick = isNearBottom(el)
    }
    stickState.set(el, { stick: true, handler })
    el.addEventListener('scroll', handler, { passive: true })
    el.scrollTop = el.scrollHeight
  },
  updated(el) {
    const state = stickState.get(el)
    if (state?.stick)
      el.scrollTop = el.scrollHeight
  },
  unmounted(el) {
    const state = stickState.get(el)
    if (state)
      el.removeEventListener('scroll', state.handler)
    stickState.delete(el)
  },
}

const normalizedRole = computed(() => {
  const r = props.message.role
  if (r === 'BOT' || r === 'assistant')
    return 'assistant'
  if (r === 'USER' || r === 'user')
    return 'user'
  if (r === 'tool')
    return 'tool'
  if (r === 'system')
    return 'system'
  return 'user'
})

const isStreaming = computed(
  () => props.message.status === 'streaming' || props.message.status === 'SENDING',
)

const activeState = computed<'waiting' | 'thinking' | 'generating' | 'awaitingConfirm' | 'executing' | 'done'>(() => {
  if (!isStreaming.value)
    return 'done'
  const toolCalls: AgentToolCall[] = props.message.toolCalls ?? []
  if (toolCalls.some(tc => tc.status === 'executing'))
    return 'executing'
  if (toolCalls.some(tc => tc.status === 'pending'))
    return 'awaitingConfirm'
  if ((props.message.content ?? '').length > 0)
    return 'generating'
  if ((props.message.thinking ?? '').length > 0)
    return 'thinking'
  return 'waiting'
})

const activeToolName = computed(() => {
  const toolCalls: AgentToolCall[] = props.message.toolCalls ?? []
  return (
    toolCalls.find(tc => tc.status === 'executing')?.toolName
    ?? toolCalls.find(tc => tc.status === 'pending')?.toolName
    ?? ''
  )
})

function resultStatus(tc: AgentToolCall): 'success' | 'error' | 'denied' | 'executing' {
  if (tc.status === 'denied')
    return 'denied'
  if (tc.status === 'error' || tc.status === 'interrupted')
    return 'error'
  if (tc.status === 'executing')
    return 'executing'
  return 'success'
}

function toolResultText(tc: AgentToolCall): string | undefined {
  if (tc.resultTruncated) {
    const full = dataStudioStore.toolResultFullBodies[tc.id]
    if (full)
      return full
  }
  if (tc.result)
    return tc.result
  if (tc.status === 'denied')
    return t('dataStudio.agent.message.toolDenied')
  if (tc.status === 'error')
    return t('dataStudio.agent.message.toolError')
  return undefined
}

function resultPreview(text: string): string {
  const first = text.split('\n')[0].trim()
  return first.length > 60
    ? `${first.slice(0, 60)}…`
    : first
}

function formatDuration(ms: number): string {
  if (ms < 1000)
    return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function formatTokens(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1000)
    return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

function formatToolArgs(tc: AgentToolCall): string {
  if (!tc.args || !Object.keys(tc.args).length)
    return tc.toolName
  try {
    return JSON.stringify(tc.args, null, 2)
  }
  catch {
    return String(tc.args)
  }
}

function toolIcon(toolName: string): string {
  const name = toolName.toLowerCase()
  if (name.includes('delete') || name.includes('remove'))
    return 'i-carbon-trash-can'
  if (
    name.includes('index_document') || name.includes('insert') || name.includes('put')
    || name.includes('create') || name.includes('write') || name.includes('save')
  ) {
    return 'i-carbon-edit'
  }
  if (name.includes('update') || name.includes('edit') || name.includes('modify'))
    return 'i-carbon-pen'
  if (name.includes('search') || name.includes('query') || name.includes('find'))
    return 'i-carbon-search'
  if (name.includes('read') || name.includes('open') || name.includes('view'))
    return 'i-carbon-document-view'
  if (name.includes('list') || name.includes('indices') || name.includes('index') || name.includes('describe'))
    return 'i-carbon-list'
  if (name.includes('execute') || name.includes('run') || name.includes('bash') || name.includes('command') || name.includes('shell'))
    return 'i-carbon-terminal'
  if (name.includes('fetch') || name.includes('http') || name.includes('request') || name.includes('web'))
    return 'i-carbon-cloud'
  if (name.includes('get'))
    return 'i-carbon-document-view'
  return 'i-carbon-data-base'
}

function toolVerb(toolName: string, tc: AgentToolCall): string {
  if (tc.status === 'denied') {
    return t(`dataStudio.agent.message.${tc.denial?.kind === 'user'
      ? 'toolRejected'
      : 'toolBlocked'}`)
  }
  if (tc.status === 'error')
    return t('dataStudio.agent.message.toolError')
  if (tc.status === 'interrupted')
    return t('dataStudio.agent.message.interruptedNotice')
  if (tc.status !== 'done') {
    return t(`dataStudio.agent.message.${tc.status === 'pending'
      ? 'awaitingConfirm'
      : 'executingTool'}`, { tool: toolName })
  }
  const name = toolName.toLowerCase()
  const args = tc.args ?? {}
  const displayArg
    = Object.entries(args)
      .filter(([k]) => k !== 'connection_id')
      .map(([, v]) => (typeof v === 'string'
        ? v
        : undefined))
      .find(v => v !== undefined) ?? ''
  const truncated = displayArg.length > 40
    ? `${displayArg.slice(0, 40)}...`
    : displayArg

  const verb = (() => {
    if (name.includes('index_document') || name.includes('create') || name.includes('write') || name.includes('insert') || name.includes('put'))
      return t('dataStudio.agent.message.toolWrote')
    if (name.includes('delete') || name.includes('remove'))
      return t('dataStudio.agent.message.toolDeleted')
    if (name.includes('update') || name.includes('edit') || name.includes('modify'))
      return t('dataStudio.agent.message.toolUpdated')
    if (name.includes('search') || name.includes('query') || name.includes('find') || name.includes('get'))
      return t('dataStudio.agent.message.toolSearched')
    if (name.includes('read') || name.includes('open') || name.includes('view') || name.includes('list') || name.includes('indices') || name.includes('index') || name.includes('describe'))
      return t('dataStudio.agent.message.toolRead')
    if (name.includes('execute') || name.includes('run') || name.includes('bash') || name.includes('command'))
      return t('dataStudio.agent.message.toolExecuted')
    return null
  })()

  if (!verb && !truncated)
    return ''
  if (!verb)
    return truncated
  return truncated
    ? `${verb} ${truncated}`
    : verb
}
</script>

<template>
  <div
    v-if="normalizedRole !== 'tool'"
    class="message-bubble" :class="[
      `message-${normalizedRole}`,
      normalizedRole === 'system' ? 'message-system' : '',
      message.status === 'error' ? 'message-error' : '',
    ]"
  >
    <div v-if="normalizedRole === 'user'" class="message-content user-content">
      <p class="whitespace-pre-wrap">
        {{ message.content }}
      </p>
    </div>

    <div
      v-else-if="normalizedRole === 'system' && message.compactionInProgress"
      class="compaction-marker compaction-marker--in-progress"
    >
      <div class="compaction-row">
        <span class="compaction-icon compaction-icon-pulsing i-carbon-archive" />
        <span class="compaction-label">
          {{ t('dataStudio.agent.message.compactionInProgress') }}
          <span class="inline-dots">
            <span class="dot" />
            <span class="dot" />
            <span class="dot" />
          </span>
        </span>
      </div>
    </div>
    <div
      v-else-if="normalizedRole === 'system' && message.preparingInProgress"
      class="compaction-marker compaction-marker--in-progress"
    >
      <div class="compaction-row">
        <span class="compaction-icon compaction-icon-pulsing i-carbon-circle-dash" />
        <span class="compaction-label">
          {{ t('dataStudio.agent.message.preparingInProgress') }}
          <span class="inline-dots">
            <span class="dot" />
            <span class="dot" />
            <span class="dot" />
          </span>
        </span>
      </div>
    </div>
    <div v-else-if="normalizedRole === 'system' && message.compaction" class="compaction-marker">
      <div class="compaction-row">
        <span class="compaction-icon i-carbon-archive" />
        <span class="compaction-label">
          {{ t('dataStudio.agent.message.compactionLabel', { trigger: t(`dataStudio.agent.message.compactionTrigger.${message.compaction.trigger}`) }) }}
        </span>
        <span class="compaction-delta">
          {{ formatTokens(message.compaction.preTokens) }}
          <span class="delta-arrow i-carbon-arrow-right" />
          {{ formatTokens(message.compaction.postTokens) }}
          <span class="delta-saved">
            -{{ formatTokens(Math.max(0, message.compaction.preTokens - message.compaction.postTokens)) }}
          </span>
        </span>
        <button
          v-if="message.compaction.summary"
          class="compaction-toggle"
          @click="summaryOpen = !summaryOpen"
        >
          <span class="compaction-chevron i-carbon-chevron-down" :class="{ open: summaryOpen }" />
          {{ t('dataStudio.agent.message.compactionSummary') }}
        </button>
      </div>
      <div v-if="message.compaction.summary" v-show="summaryOpen" class="compaction-summary-body">
        <MarkdownRender :markdown="message.compaction.summary" class="markdown-body" />
      </div>
    </div>
    <div v-else-if="normalizedRole === 'assistant'" class="assistant-wrapper">
      <!-- Activity timeline: thinking + tool call/result pairs -->
      <div
        v-if="message.thinking || message.toolCalls?.length || isStreaming"
        class="activity-list"
      >
        <!-- Iteration header -->
        <div
          v-if="iterationIndex !== undefined && message.toolCalls?.length"
          class="iteration-header"
        >
          <span class="iteration-icon i-carbon-repeat" />
          <span class="iteration-label">
            {{ t('dataStudio.agent.message.iterationLabel', { n: iterationIndex + 1 }) }}
          </span>
        </div>

        <!-- Thinking node -->
        <details
          v-if="message.thinking || isStreaming"
          class="activity-item-details"
          :open="isStreaming && !message.content && !!message.thinking"
        >
          <summary class="activity-item">
            <span
              class="activity-icon i-carbon-idea"
              :class="{ 'activity-icon-pulsing': activeState === 'waiting' }"
            />
            <span class="activity-label">
              <span v-if="activeState === 'waiting'" class="activity-label-streaming">
                {{ t('dataStudio.agent.message.waitingForModel') }}
                <span class="inline-dots">
                  <span class="dot" />
                  <span class="dot" />
                  <span class="dot" />
                </span>
              </span>
              <span v-else-if="activeState === 'thinking'" class="activity-label-streaming">
                {{ t('dataStudio.agent.message.thinkingInProgress') }}
                <span class="inline-dots">
                  <span class="dot" />
                  <span class="dot" />
                  <span class="dot" />
                </span>
              </span>
              <span v-else-if="activeState === 'generating'" class="activity-label-streaming">
                {{ t('dataStudio.agent.message.generating') }}
                <span class="inline-dots">
                  <span class="dot" />
                  <span class="dot" />
                  <span class="dot" />
                </span>
              </span>
              <span v-else-if="activeState === 'awaitingConfirm'" class="activity-label-streaming">
                {{ t('dataStudio.agent.message.awaitingConfirm', { tool: activeToolName }) }}
              </span>
              <span v-else-if="activeState === 'executing'" class="activity-label-streaming">
                {{ t('dataStudio.agent.message.executingTool', { tool: activeToolName }) }}
                <span class="inline-dots">
                  <span class="dot" />
                  <span class="dot" />
                  <span class="dot" />
                </span>
              </span>
              <span v-else class="thinking-done-label">
                {{ t('dataStudio.agent.message.thinkingDone') }}
                <span v-if="message.thinkingDuration" class="duration-badge">
                  {{ t('dataStudio.agent.message.thinkingDuration', { s: message.thinkingDuration }) }}
                </span>
              </span>
            </span>
            <span v-if="message.thinking" class="activity-chevron i-carbon-chevron-down" />
          </summary>
          <div v-if="message.thinking" v-auto-stick class="activity-body thinking-body">
            <MarkdownRender :markdown="message.thinking" class="markdown-body" />
          </div>
        </details>

        <div v-if="message.content && message.toolCalls?.length" class="activity-inline-content">
          <MarkdownRender :markdown="message.content" class="markdown-body" />
        </div>

        <template v-for="tc in message.toolCalls" :key="tc.id">
          <details class="activity-item-details">
            <summary class="activity-item">
              <span class="activity-icon" :class="toolIcon(tc.toolName)" />
              <span class="tool-name-badge">{{ tc.toolName }}</span>
              <span class="activity-label tool-verb-label">{{ toolVerb(tc.toolName, tc) }}</span>
              <span
                v-if="tc.status === 'executing'"
                class="activity-status-icon executing i-carbon-renew animate-spin"
              />
              <span
                v-else-if="tc.status === 'pending'"
                class="activity-status-icon pending i-carbon-time"
              />
              <span
                v-else-if="tc.status === 'done'"
                class="activity-status-icon done i-carbon-checkmark"
              />
              <span
                v-else-if="tc.status === 'error'"
                class="activity-status-icon error i-carbon-warning"
              />
              <span
                v-else-if="tc.status === 'denied'"
                class="activity-status-icon denied i-carbon-subtract"
              />
              <span
                v-if="tc.durationMs !== undefined && tc.status === 'done'"
                class="duration-badge"
              >
                {{ formatDuration(tc.durationMs) }}
              </span>
              <span
                v-if="
                  toolResultText(tc)
                    && (tc.status === 'done' || tc.status === 'error' || tc.status === 'executing')
                "
                class="result-preview"
                :class="`result-preview-${resultStatus(tc)}`"
              >
                {{ resultPreview(toolResultText(tc)!) }}
              </span>
              <span class="activity-chevron i-carbon-chevron-down" />
            </summary>
            <div v-auto-stick class="activity-body tool-body-wrapper">
              <pre class="tool-args-pre">{{ formatToolArgs(tc) }}</pre>
              <pre
                v-if="toolResultText(tc)"
                class="tool-result-pre"
                :class="[
                  `result-body-${resultStatus(tc)}`,
                  tc.status !== 'done' ? 'muted-body' : '',
                ]"
              >{{ toolResultText(tc) }}</pre>
            </div>
          </details>
          <div
            v-if="tc.status === 'denied' || tc.status === 'error' || tc.status === 'interrupted'"
            class="tool-outcome-notice"
            :class="{ 'tool-outcome-notice--rejected': tc.denial?.kind === 'user' || tc.status === 'interrupted' }"
            :role="historical ? 'note' : 'alert'"
          >
            <span aria-hidden="true" class="i-carbon-warning shrink-0 h-4 w-4" />
            <div class="min-w-0 space-y-2">
              <p class="leading-relaxed font-medium">
                {{ outcomeTitle(tc) }}
              </p>
              <p v-if="connectionLabel(tc)" class="text-xs text-foreground break-words">
                {{ t('dataStudio.agent.message.connectionLabel', { name: connectionLabel(tc) }) }}
                <span v-if="tc.denial?.action"> · {{ t('dataStudio.agent.message.requiredAction', { action: t(`aiPermissions.${tc.denial.action}`) }) }}</span>
              </p>
              <p v-if="tc.status === 'denied' && tc.denial?.kind !== 'user' && tc.denial?.kind !== 'unavailable'" class="text-xs text-foreground leading-relaxed">
                {{ t(`dataStudio.agent.message.denialSource.${tc.denial?.source ?? 'unknown'}`) }}
              </p>
              <p v-if="tc.denial?.kind === 'unavailable' || tc.denial?.kind === 'invalid_input'" class="text-xs text-foreground leading-relaxed">
                {{ tc.denial.message }}
              </p>
              <div v-if="tc.status === 'denied'" class="flex flex-wrap gap-2">
                <Button v-if="tc.denial?.kind !== 'user' && tc.denial?.kind !== 'unavailable'" type="button" variant="outline" size="sm" class="text-foreground" :disabled="!canRetry" @click="emit('reviewPermissions', tc)">
                  {{ t('dataStudio.agent.message.reviewPermissions') }}
                </Button>
                <Button type="button" variant="ghost" size="sm" class="text-foreground" :disabled="!canRetry" @click="emit('retryToolCall', tc)">
                  {{ t('dataStudio.agent.message.retryRequest') }}
                </Button>
              </div>
            </div>
          </div>
        </template>
      </div>

      <!-- Main response content (only when not part of an activity timeline) -->
      <div
        v-if="message.content && !message.toolCalls?.length"
        class="message-content assistant-content"
      >
        <MarkdownRender :markdown="message.content" class="markdown-body" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.message-bubble {
  display: flex;
  margin-bottom: 16px;
}

.message-bubble.message-user {
  justify-content: flex-end;
  padding: 4px 6px 6px 0;
}

.message-bubble.message-assistant,
.message-bubble.message-tool {
  justify-content: flex-start;
}

.assistant-wrapper {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
}

.message-content {
  max-width: 85%;
  padding: 10px 14px;
  border-radius: 12px;
  font-size: var(--font-size-form);
  line-height: 1.5;
}

.user-content {
  padding: 10px 16px;
  border-radius: 20px;
  background: var(--chat-user-glass-bg);
  color: hsl(var(--foreground));
  border: 1px solid var(--chat-user-glass-border);
  box-shadow: var(--chat-user-glass-shadow);
  -webkit-backdrop-filter: blur(12px) saturate(140%);
  backdrop-filter: blur(12px) saturate(140%);
  overflow-wrap: anywhere;
}

.assistant-content {
  background: transparent;
  color: hsl(var(--foreground));
  padding: 2px 0;
  border-radius: 0;
  max-width: 100%;
  width: 100%;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.message-error .assistant-content {
  background: hsl(var(--destructive) / 0.08);
  border: 1px solid hsl(var(--destructive) / 0.3);
  border-radius: 12px;
  padding: 10px 14px;
  color: hsl(var(--destructive-text));
}

.activity-list {
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: 2px 0 6px 0;
  width: 100%;
  position: relative;
}

.activity-list::before {
  content: '';
  position: absolute;
  left: 6px;
  top: 8px;
  bottom: 8px;
  width: 1px;
  background: hsl(var(--border));
}

.iteration-header {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 2px 0 4px 20px;
  margin-bottom: 1px;
}

.iteration-icon {
  width: 10px;
  height: 10px;
  color: hsl(var(--muted-foreground));
  flex-shrink: 0;
  margin-left: 2px;
  position: relative;
  z-index: 1;
}

.iteration-label {
  font-size: var(--font-size-caption);
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: hsl(var(--muted-foreground));
  user-select: none;
}

.activity-item-details {
  width: 100%;
  min-width: 0;
}

.activity-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0 4px 20px;
  cursor: pointer;
  user-select: none;
  list-style: none;
  position: relative;
}

.activity-item::-webkit-details-marker {
  display: none;
}

.activity-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: hsl(var(--muted-foreground));
}

.activity-label {
  font-size: var(--font-size-body);
  color: hsl(var(--muted-foreground));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0;
}

.activity-label-streaming {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.thinking-done-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.duration-badge {
  font-size: var(--font-size-caption);
  font-weight: 500;
  color: hsl(var(--muted-foreground));
  background: hsl(var(--muted));
  padding: 1px 6px;
  border-radius: 9px;
  letter-spacing: 0.02em;
  flex-shrink: 0;
}

.inline-dots {
  display: inline-flex;
  gap: 3px;
  align-items: center;
}

.tool-name-badge {
  font-size: var(--font-size-dense);
  font-family: ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Monaco, monospace;
  color: hsl(var(--foreground) / 0.75);
  background: hsl(var(--muted));
  border: 1px solid hsl(var(--border) / 0.6);
  padding: 1px 5px;
  border-radius: 4px;
  flex-shrink: 0;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-verb-label {
  font-size: var(--font-size-dense);
  color: hsl(var(--muted-foreground));
}

.activity-status-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}

.activity-status-icon.executing {
  color: hsl(var(--primary-text));
}

.activity-status-icon.done {
  color: hsl(142 72% 45%);
}

.activity-status-icon.pending {
  color: hsl(var(--muted-foreground));
}

.activity-status-icon.error {
  color: hsl(var(--destructive-text));
}

.activity-status-icon.denied {
  color: hsl(var(--destructive-text));
}

.result-preview {
  font-size: var(--font-size-dense);
  color: hsl(var(--muted-foreground));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 180px;
  flex-shrink: 1;
  min-width: 0;
}

.result-preview-error,
.result-preview-denied {
  color: hsl(var(--destructive-text));
}

.result-preview-executing {
  color: hsl(var(--primary-text));
}

.tool-body-wrapper {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tool-args-pre,
.tool-result-pre {
  margin: 0;
  font-family: ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Monaco, monospace;
  font-size: var(--font-size-dense);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  overflow-wrap: anywhere;
}

.tool-result-pre {
  color: hsl(var(--foreground) / 0.8);
  background: hsl(var(--muted) / 0.35);
  padding: 8px 12px;
  border-radius: 6px;
}

.result-body-error,
.result-body-denied {
  color: hsl(var(--destructive-text));
}

.tool-outcome-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 4px 0 12px 20px;
  padding: 10px 12px;
  border: 1px solid hsl(var(--destructive-border));
  border-radius: 6px;
  background: hsl(var(--destructive-muted));
  color: hsl(var(--destructive-text));
  font-size: var(--font-size-body);
  overflow-wrap: anywhere;
}

.tool-outcome-notice--rejected {
  border-color: hsl(var(--warning-border));
  background: hsl(var(--warning-muted));
  color: hsl(var(--warning));
}

.activity-chevron {
  width: 11px;
  height: 11px;
  color: hsl(var(--muted-foreground));
  flex-shrink: 0;
  transition: transform 0.18s ease;
}

details[open] .activity-chevron {
  transform: rotate(180deg);
}

.activity-body {
  margin: 0 0 4px 42px;
  padding: 6px 10px;
  font-size: var(--font-size-dense);
  line-height: 1.6;
  color: hsl(var(--muted-foreground));
  background: hsl(var(--muted) / 0.5);
  border-radius: 6px;
  overflow-wrap: anywhere;
  max-height: 260px;
  overflow-y: auto;
  overflow-x: hidden;
  box-sizing: border-box;
}

.activity-body.thinking-body {
  font-style: italic;
  opacity: 0.85;
  line-height: 1.45;
  padding: 4px 8px;
  white-space: normal;
  word-break: normal;
}

.activity-body.thinking-body :deep(p) {
  margin: 0 0 4px;
}

.activity-body.thinking-body :deep(h1),
.activity-body.thinking-body :deep(h2),
.activity-body.thinking-body :deep(h3),
.activity-body.thinking-body :deep(h4),
.activity-body.thinking-body :deep(h5),
.activity-body.thinking-body :deep(h6) {
  font-size: var(--font-size-dense);
  margin: 6px 0 2px;
}

.activity-body.thinking-body :deep(ul),
.activity-body.thinking-body :deep(ol),
.activity-body.thinking-body :deep(pre),
.activity-body.thinking-body :deep(blockquote) {
  margin: 4px 0;
}

.activity-body.thinking-body :deep(.markdown-body > :first-child),
.activity-body.thinking-body :deep(p:first-child) {
  margin-top: 0;
}

.activity-body.thinking-body :deep(.markdown-body > :last-child),
.activity-body.thinking-body :deep(p:last-child) {
  margin-bottom: 0;
}

.dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: hsl(var(--muted-foreground));
  animation: typing-bounce 1.4s infinite ease-in-out both;
}

.dot:nth-child(1) {
  animation-delay: -0.32s;
}

.dot:nth-child(2) {
  animation-delay: -0.16s;
}

@keyframes typing-bounce {
  0%, 80%, 100% { transform: scale(0); }
  40% { transform: scale(1); }
}

.activity-inline-content {
  padding: 4px 0 4px 20px;
  font-size: var(--font-size-body);
  line-height: 1.55;
  color: hsl(var(--foreground));
}

.markdown-body :deep(p) {
  margin: 0 0 8px;
}

.markdown-body :deep(p:last-child) {
  margin-bottom: 0;
}

.markdown-body :deep(pre) {
  background: hsl(var(--muted) / 0.45);
  border: 1px solid hsl(var(--border));
  border-radius: 8px;
  margin: 10px 0;
  overflow: hidden;
}

.markdown-body :deep(:not(pre) > code) {
  padding: 1px 5px;
  border-radius: 4px;
  background: hsl(var(--muted));
  font-size: var(--font-size-dense);
  font-family: ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Monaco, monospace;
}

.markdown-body :deep(pre > code) {
  display: block;
  padding: 14px 16px;
  overflow-x: auto;
  font-size: var(--font-size-dense);
  line-height: 1.6;
  background: none;
  border: none;
  font-weight: 400;
}

.markdown-body :deep(table) {
  border-collapse: collapse;
  width: 100%;
  margin: 8px 0;
  font-size: var(--font-size-dense);
}

.markdown-body :deep(th),
.markdown-body :deep(td) {
  border: 1px solid hsl(var(--border));
  padding: 5px 10px;
  text-align: left;
}

.markdown-body :deep(th) {
  background: hsl(var(--muted));
  font-weight: 600;
  color: hsl(var(--foreground));
}

.markdown-body :deep(tr:nth-child(even) td) {
  background: hsl(var(--muted) / 0.4);
}

.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3),
.markdown-body :deep(h4),
.markdown-body :deep(h5),
.markdown-body :deep(h6) {
  margin-top: 16px;
  margin-bottom: 8px;
  font-weight: 600;
  line-height: 1.3;
  color: hsl(var(--foreground));
}

.markdown-body :deep(h1) {
  font-size: var(--font-size-page-title);
  margin-top: 24px;
  margin-bottom: 12px;
  border-bottom: 1px solid hsl(var(--border));
  padding-bottom: 6px;
}

.markdown-body :deep(h2) {
  font-size: var(--font-size-title);
  margin-top: 20px;
  margin-bottom: 10px;
  border-bottom: 1px solid hsl(var(--border));
  padding-bottom: 4px;
}

.markdown-body :deep(h3) {
  font-size: var(--font-size-form);
  margin-top: 18px;
}

.markdown-body :deep(h4) {
  font-size: var(--font-size-body);
  margin-top: 16px;
}

.markdown-body :deep(h5) {
  font-size: var(--font-size-dense);
  margin-top: 14px;
}

.markdown-body :deep(h6) {
  font-size: var(--font-size-caption);
  margin-top: 14px;
  color: hsl(var(--muted-foreground));
}

.markdown-body :deep(strong) {
  font-weight: 600;
  color: hsl(var(--foreground));
}

.markdown-body :deep(em) {
  font-style: italic;
}

.markdown-body :deep(a) {
  color: hsl(var(--primary-text));
  text-decoration: underline;
  text-underline-offset: 2px;
}

.markdown-body :deep(blockquote) {
  margin: 8px 0;
  padding: 4px 14px;
  border-left: 3px solid hsl(var(--border));
  color: hsl(var(--muted-foreground));
}

.markdown-body :deep(blockquote p) {
  margin: 4px 0;
}

.markdown-body :deep(hr) {
  height: 1px;
  padding: 0;
  margin: 16px 0;
  background-color: hsl(var(--border));
  border: 0;
}

.markdown-body :deep(ul),
.markdown-body :deep(ol) {
  padding-left: 20px;
  margin: 4px 0;
}

.markdown-body :deep(li) {
  margin: 2px 0;
}

.markdown-body :deep(li > ul),
.markdown-body :deep(li > ol) {
  margin: 0;
}

.markdown-body :deep(del) {
  text-decoration: line-through;
  opacity: 0.6;
}

.markdown-body :deep(.task-list-item) {
  list-style: none;
  margin-left: -20px;
}

.markdown-body :deep(.task-list-item input[type='checkbox']) {
  margin: 0 6px 0 0;
  accent-color: hsl(var(--primary));
  width: 14px;
  height: 14px;
  vertical-align: middle;
  cursor: default;
}

.markdown-body :deep(a:hover) {
  text-decoration: underline;
  opacity: 0.85;
}

.message-bubble.message-system {
  justify-content: stretch;
  margin-bottom: 12px;
}

.compaction-marker {
  display: block;
  margin: 4px 0;
}

.compaction-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: hsl(var(--muted) / 0.4);
  border: 1px solid hsl(var(--border) / 0.5);
  border-radius: 8px;
  max-width: fit-content;
  font-size: var(--font-size-dense);
  color: hsl(var(--muted-foreground));
}

.compaction-icon {
  width: 12px;
  height: 12px;
  color: hsl(var(--muted-foreground));
  flex-shrink: 0;
}

.compaction-label {
  font-weight: 500;
  letter-spacing: 0.01em;
}

.compaction-delta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Monaco, monospace;
  font-size: var(--font-size-dense);
  color: hsl(var(--foreground) / 0.75);
  padding: 1px 8px;
  background: hsl(var(--background));
  border: 1px solid hsl(var(--border) / 0.5);
  border-radius: 8px;
}

.delta-arrow {
  width: 10px;
  height: 10px;
  color: hsl(var(--muted-foreground));
}

.delta-saved {
  margin-left: 4px;
  padding-left: 6px;
  border-left: 1px solid hsl(var(--border) / 0.6);
  color: hsl(142 72% 38%);
  font-weight: 600;
}

.compaction-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  background: none;
  border: none;
  cursor: pointer;
  font-size: var(--font-size-dense);
  color: hsl(var(--muted-foreground));
  padding: 0;
  margin-left: 4px;
}

.compaction-chevron {
  width: 10px;
  height: 10px;
  transition: transform 0.18s ease;
}

.compaction-chevron.open {
  transform: rotate(180deg);
}

.compaction-summary-body {
  margin-top: 6px;
  padding: 8px 12px;
  background: hsl(var(--muted) / 0.4);
  border-radius: 8px;
  font-size: var(--font-size-dense);
  line-height: 1.55;
  color: hsl(var(--foreground) / 0.85);
  max-height: 240px;
  overflow-y: auto;
  max-width: 600px;
}

.activity-icon-pulsing {
  animation: subtle-pulse 1.8s ease-in-out infinite;
}

@keyframes subtle-pulse {
  0%, 100% { opacity: 0.6; }
  50% { opacity: 1; }
}

.compaction-icon-pulsing {
  animation: compaction-pulse 1.4s ease-in-out infinite;
}

@keyframes compaction-pulse {
  0%, 100% { opacity: 0.5; transform: scale(1); }
  50% { opacity: 1; transform: scale(1.1); }
}

.compaction-marker--in-progress .compaction-row {
  background: hsl(var(--muted) / 0.55);
  border-color: hsl(var(--primary) / 0.3);
}

@media (prefers-reduced-motion: reduce) {
  .dot,
  .activity-icon-pulsing,
  .compaction-icon-pulsing {
    animation: none;
  }

  .activity-chevron,
  .compaction-chevron {
    transition: none;
  }
}
</style>

<style>
/* Make markdown table borders visible in dark mode */
.dark .markdown-body th,
.dark .markdown-body td {
  border-color: hsl(217.2 32.6% 30%) !important;
}
</style>
