import type { ToolDefinition, ToolMetadata } from '@/datasources/agentApi'
import type { AgentSession, AgentSessionStopReason, AgentToolCall } from '@/store/dataStudioStore'
import { ulid } from 'ulidx'
import { parseToolArguments } from '@/common'
import {
  agentApi,

} from '@/datasources/agentApi'
import {

  useDataStudioStore,
} from '@/store/dataStudioStore'

type SessionRuntime = {
  tools?: Array<ToolDefinition>
  metadata?: Record<string, ToolMetadata>
}

const sessionRuntimes = new Map<string, SessionRuntime>()
type Unlisten = () => void
let runtime: { ready: Promise<void>, dispose: () => void } | null = null

// Tool execution timeout: mark tool as error if no result arrives within 60s
const TOOL_TIMEOUT_MS = 60_000
const toolTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

function setToolTimeout(toolCallId: string, sessionId: string, assistantMsgId: string) {
  clearToolTimeout(toolCallId)
  const timer = setTimeout(() => {
    toolTimeouts.delete(toolCallId)
    const store = useDataStudioStore()
    const session = getSessionById(store.sessions, sessionId)
    if (!session)
      return
    store.updateToolCallStatus(assistantMsgId, toolCallId, 'error', 'Tool execution timed out', undefined, sessionId)
    store.removeOrphanedStreamingMessages(sessionId)
  }, TOOL_TIMEOUT_MS)
  toolTimeouts.set(toolCallId, timer)
}

function clearToolTimeout(toolCallId: string) {
  const timer = toolTimeouts.get(toolCallId)
  if (timer) {
    clearTimeout(timer)
    toolTimeouts.delete(toolCallId)
  }
}

function getSessionRuntime(sessionId: string): SessionRuntime {
  if (!sessionRuntimes.has(sessionId))
    sessionRuntimes.set(sessionId, {})
  return sessionRuntimes.get(sessionId)!
}

function clearSessionRuntime(sessionId: string) {
  sessionRuntimes.delete(sessionId)
}

function getSessionById(sessions: Array<AgentSession>, sessionId: string): AgentSession | undefined {
  return sessions.find(s => s.id === sessionId)
}

function shouldRequireConfirmation(session: AgentSession, toolName: string, riskLevel: AgentToolCall['riskLevel']): boolean {
  const rule = useDataStudioStore().findConfirmationRule(session.id, toolName)
  if (rule?.action === 'allow' || rule?.action === 'deny')
    return false
  if (riskLevel === 'safe')
    return false
  if (riskLevel === 'destructive')
    return true
  return session.permissionsMode !== 'Auto'
}

function isDeniedByRule(sessionId: string, toolName: string): boolean {
  return useDataStudioStore().findConfirmationRule(sessionId, toolName)?.action === 'deny'
}

// One listener set serves both chat surfaces for the lifetime of the app.
const initAgentRuntime = (): Promise<void> => {
  if (runtime)
    return runtime.ready

  let unlisteners: Unlisten[] = []
  let disposed = false
  const dispose = () => {
    disposed = true
    unlisteners.forEach(unlisten => unlisten())
    unlisteners = []
  }
  const ready = registerAgentEvents(async (registration) => {
    const unlisten = await registration
    if (disposed) {
      unlisten()
      throw new Error('Agent event listeners were disposed')
    }
    unlisteners = [...unlisteners, unlisten]
  }).catch((error) => {
    dispose()
    if (runtime?.ready === ready)
      runtime = null
    throw error
  })
  runtime = { ready, dispose }
  return ready
}

function finishSessionTools(session_id: string, status: 'done' | 'error') {
  const store = useDataStudioStore()
  const session = getSessionById(store.sessions, session_id)
  store.removePreparingPlaceholder(session_id)
  session?.messages.forEach((message) => {
    const unresolved = message.toolCalls?.some(call => ['pending', 'confirmed', 'executing'].includes(call.status))
    if (unresolved) {
      store.setMessageToolCalls(message.id, (message.toolCalls ?? []).map((call) => {
        if (!['pending', 'confirmed', 'executing'].includes(call.status))
          return call
        clearToolTimeout(call.id)
        return { ...call, status: 'interrupted', requiresConfirmation: false }
      }), session_id)
    }
    if (message.status === 'streaming')
      store.setMessageStatus(message.id, status, session_id)
  })
}

async function registerAgentEvents(register: (registration: Promise<Unlisten>) => Promise<void>): Promise<void> {
  await register(
    agentApi.onAgentLoopDelta(({ session_id, content }) => {
      const store = useDataStudioStore()
      store.removePreparingPlaceholder(session_id)
      const session = getSessionById(store.sessions, session_id)
      if (!session)
        return

      const streamingMsg = [...session.messages]
        .reverse()
        .find(message => message.role === 'assistant' && message.status === 'streaming')

      if (streamingMsg) {
        store.updateStreamingContent(streamingMsg.id, content, session_id)
        return
      }

      const lastAssistant = [...session.messages]
        .reverse()
        .find(message => message.role === 'assistant')
      const hasUnresolvedTools = lastAssistant?.toolCalls?.some(
        toolCall => toolCall.status === 'executing' || toolCall.status === 'pending',
      )

      if (!hasUnresolvedTools) {
        store.addMessage({
          id: ulid(),
          role: 'assistant',
          content,
          status: 'streaming',
          timestamp: Date.now(),
        }, session_id)
      }
    }),
  )

  await register(
    agentApi.onAgentLoopThinkingDelta(({ session_id, content }) => {
      const store = useDataStudioStore()
      store.removePreparingPlaceholder(session_id)
      const session = getSessionById(store.sessions, session_id)
      if (!session)
        return

      const streamingMsg = [...session.messages]
        .reverse()
        .find(message => message.role === 'assistant' && message.status === 'streaming')

      if (streamingMsg) {
        store.updateStreamingThinking(streamingMsg.id, content, session_id)
        return
      }

      store.addMessage({
        id: ulid(),
        role: 'assistant',
        content: '',
        thinking: content,
        status: 'streaming',
        timestamp: Date.now(),
      }, session_id)
    }),
  )

  await register(
    agentApi.onAgentLoopToolCall(({ session_id, tool_call_id, tool_name, arguments: args, risk_level, confirmation_required }) => {
      clearToolTimeout(tool_call_id)
      const store = useDataStudioStore()
      store.removePreparingPlaceholder(session_id)
      store.setSessionActiveTool(session_id, tool_name)
      const session = getSessionById(store.sessions, session_id)
      if (!session)
        return

      const runtime = getSessionRuntime(session_id)
      const riskLevel = risk_level ?? (runtime.metadata?.[tool_name]?.riskLevel as AgentToolCall['riskLevel']) ?? 'elevated'
      const needsConfirmation = confirmation_required ?? shouldRequireConfirmation(session, tool_name, riskLevel)
      const denied = isDeniedByRule(session_id, tool_name)

      const toolCall: AgentToolCall = {
        id: tool_call_id,
        toolName: tool_name,
        args: parseToolArguments(args),
        status: denied
          ? 'denied'
          : needsConfirmation ? 'pending' : 'executing',
        riskLevel,
        requiresConfirmation: needsConfirmation,
      }

      const existingAssistant = session.messages.find(message => message.toolCalls?.some(call => call.id === tool_call_id))
      const streamingAssistant = [...session.messages]
        .reverse()
        .find(message => message.role === 'assistant' && message.status === 'streaming')
      const lastAssistant
        = existingAssistant ?? streamingAssistant
          ?? [...session.messages].reverse().find(message => message.role === 'assistant')

      const messageId = lastAssistant?.id ?? ulid()
      if (lastAssistant) {
        store.setMessageToolCalls(lastAssistant.id, [
          ...(lastAssistant.toolCalls ?? []).filter(call => call.id !== tool_call_id),
          toolCall,
        ], session_id)
      }
      else {
        store.addMessage({
          id: messageId,
          role: 'assistant',
          content: '',
          status: 'streaming',
          timestamp: Date.now(),
          toolCalls: [toolCall],
        }, session_id)
      }

      if (denied) {
        agentApi.confirmToolCall(tool_call_id, false).catch(() => undefined)
        return
      }

      if (!needsConfirmation) {
        // Tool about to execute — set timeout in case it never returns
        setToolTimeout(tool_call_id, session_id, messageId)
        agentApi.confirmToolCall(tool_call_id, true).catch(() => undefined)
      }
      else {
        store.setSessionStatus(session_id, 'waiting_confirmation')
      }
    }),
  )

  await register(
    agentApi.onAgentLoopToolResult(({ session_id, tool_call_id, envelope, error, denied, denial, tool_name, arguments: args }) => {
      clearToolTimeout(tool_call_id)
      const store = useDataStudioStore()
      store.setSessionActiveTool(session_id, null)
      const session = getSessionById(store.sessions, session_id)
      if (!session)
        return

      const assistantMsg = [...session.messages]
        .reverse()
        .find(
          message =>
            message.role === 'assistant'
            && message.toolCalls?.some(toolCall => toolCall.id === tool_call_id),
        )

      if (!assistantMsg && (denied || error) && tool_name) {
        const target = [...session.messages].reverse().find(message => message.role === 'assistant')
        if (target) {
          const rejected: AgentToolCall = {
            id: tool_call_id,
            toolName: tool_name,
            args: parseToolArguments(args),
            status: denied ? 'denied' : 'error',
            riskLevel: 'safe',
            requiresConfirmation: false,
            result: envelope.summary,
            denial,
          }
          store.setMessageToolCalls(target.id, [
            ...(target.toolCalls ?? []),
            rejected,
          ], session_id)
        }
      }

      if (assistantMsg) {
        store.updateToolCallStatus(
          assistantMsg.id,
          tool_call_id,
          denied
            ? 'denied'
            : error ? 'error' : 'done',
          envelope.summary,
          envelope.metadata?.duration_ms,
          session_id,
        )

        if (denial) {
          const updated = getSessionById(store.sessions, session_id)?.messages.find(message => message.id === assistantMsg.id)
          store.setMessageToolCalls(assistantMsg.id, (updated?.toolCalls ?? []).map(call => call.id === tool_call_id
            ? { ...call, denial, requiresConfirmation: false }
            : call), session_id)
        }

        if (envelope.full_result) {
          store.toolResultFullBodies = {
            ...store.toolResultFullBodies,
            [tool_call_id]: envelope.full_result,
          }
        }
      }
    }),
  )

  await register(
    agentApi.onAgentLoopBlocked(({ session_id }) => {
      const store = useDataStudioStore()
      finishSessionTools(session_id, 'done')
      store.setSessionStatus(session_id, 'blocked')
      store.clearSessionProgress(session_id)
      store.setSessionActiveTool(session_id, null)
      store.removeOrphanedStreamingMessages(session_id)
    }),
  )

  await register(
    agentApi.onAgentLoopStepDone(({ session_id }) => {
      const store = useDataStudioStore()
      const session = getSessionById(store.sessions, session_id)
      if (!session)
        return

      const streamingMsg = [...session.messages]
        .reverse()
        .find(message => message.role === 'assistant' && message.status === 'streaming')

      if (streamingMsg) {
        store.setMessageStatus(streamingMsg.id, 'done', session_id)
        store.removeOrphanedStreamingMessages(session_id)
      }
    }),
  )

  await register(
    agentApi.onAgentLoopDone(({ session_id }) => {
      const store = useDataStudioStore()
      const session = getSessionById(store.sessions, session_id)
      if (session) {
        session.messages
          .filter(message => message.role === 'assistant' && message.status === 'streaming')
          .forEach(message => store.setMessageStatus(message.id, 'done', session_id))
      }
      store.setSessionStatus(session_id, 'idle')
      store.removeOrphanedStreamingMessages(session_id)
      store.clearSessionError(session_id)
    }),
  )

  await register(
    agentApi.onAgentLoopStopped(({ session_id, reason, message }) => {
      const store = useDataStudioStore()
      if (reason === 'cancelled') {
        finishSessionTools(session_id, 'done')
        store.clearSessionStop(session_id)
        store.setSessionStatus(session_id, 'idle')
        return
      }
      const normalized = ([
        'iteration_cap',
        'wall_clock_budget',
        'token_budget',
        'llm_error',
      ].includes(reason)
        ? reason
        : 'iteration_cap') as AgentSessionStopReason
      store.setSessionStopped(session_id, normalized, message)
      store.removeOrphanedStreamingMessages(session_id)
      store.clearSessionProgress(session_id)
      store.clearSessionError(session_id)
    }),
  )

  await register(
    agentApi.onAgentLoopError(({ session_id, error }) => {
      const store = useDataStudioStore()
      finishSessionTools(session_id, error === 'cancelled'
        ? 'done'
        : 'error')
      if (error === 'cancelled') {
        store.setSessionStatus(session_id, 'idle')
        store.removeOrphanedStreamingMessages(session_id)
        return
      }
      store.setSessionStatus(session_id, 'error')
      store.setSessionError(session_id, error)
      store.clearSessionProgress(session_id)
    }),
  )

  await register(
    agentApi.onAgentLoopSummaryInjected((payload) => {
      const store = useDataStudioStore()
      store.replaceCompactionInProgressWithMarker({
        trigger: payload.trigger,
        pre_tokens: payload.pre_tokens,
        post_tokens: payload.post_tokens,
        removed_count: payload.removed_count,
        fallback_keep_pairs: payload.fallback_keep_pairs,
      }, payload.session_id)
    }),
  )

  await register(
    agentApi.onAgentLoopIteration(({ session_id, iter_count, max_iterations }) => {
      const store = useDataStudioStore()
      store.setSessionProgress(session_id, {
        phase: 'iterating',
        iter: iter_count,
        maxIter: max_iterations,
      })
    }),
  )

  await register(
    agentApi.onAgentLoopWaitingLlm(({ session_id, iter_count }) => {
      const store = useDataStudioStore()
      store.removePreparingPlaceholder(session_id)
      store.setSessionProgress(session_id, {
        phase: 'waiting_llm',
        iter: iter_count,
      })
      const session = store.sessions.find(s => s.id === session_id)
      if (
        session
        && !session.messages.some(m => m.role === 'assistant' && m.status === 'streaming')
      ) {
        store.addMessage({
          id: ulid(),
          role: 'assistant',
          content: '',
          status: 'streaming',
          timestamp: Date.now(),
        }, session_id)
      }
    }),
  )

  await register(
    agentApi.onAgentLoopCompacting(({ session_id, phase }) => {
      const store = useDataStudioStore()
      if (phase === 'start') {
        store.removePreparingPlaceholder(session_id)
        store.setSessionProgress(session_id, { phase: 'compacting' })
        store.addMessage({
          id: `compacting-${session_id}`,
          role: 'system',
          content: '',
          timestamp: Date.now(),
          status: 'done',
          compactionInProgress: true,
        }, session_id)
      }
      else {
        const existing = store.getSessionProgress(session_id)
        store.setSessionProgress(session_id, {
          phase: 'iterating',
          iter: existing?.iter,
          maxIter: existing?.maxIter,
        })
      }
    }),
  )

  await register(
    agentApi.onAgentLoopUsage(({ session_id, usage }) => {
      const session = getSessionById(useDataStudioStore().sessions, session_id)
      if (session)
        session.providerUsage = usage
    }),
  )
  await register(
    agentApi.onAgentOutputTruncated(({ session_id }) => {
      const session = getSessionById(useDataStudioStore().sessions, session_id)
      if (session)
        session.outputTruncated = true
    }),
  )
  await register(
    agentApi.onAgentLoopWarning(({ session_id, warning }) => {
      console.warn(`[AgentRuntime] Session ${session_id}: ${warning}`)
    }),
  )

  await register(
    agentApi.onAgentContextUsage((payload) => {
      const store = useDataStudioStore()
      store.setSessionTokenUsage(payload.session_id, payload.used_tokens, payload.capacity)
    }),
  )

  await register(
    agentApi.onAgentLoopToolRetry(({ session_id, tool_call_id, attempt, max_attempts, delay_secs }) => {
      const store = useDataStudioStore()
      const session = getSessionById(store.sessions, session_id)
      if (!session)
        return
      const assistantMsg = [...session.messages].reverse().find(
        m => m.role === 'assistant' && m.toolCalls?.some(tc => tc.id === tool_call_id),
      )
      if (assistantMsg) {
        setToolTimeout(tool_call_id, session_id, assistantMsg.id)
        store.updateToolCallStatus(
          assistantMsg.id,
          tool_call_id,
          'executing',
          `Retrying in ${delay_secs}s (${attempt}/${max_attempts})`,
          undefined,
          session_id,
        )
      }
    }),
  )
}

function disposeAgentRuntime() {
  runtime?.dispose()
  runtime = null
  sessionRuntimes.clear()
  for (const timer of toolTimeouts.values())
    clearTimeout(timer)
  toolTimeouts.clear()
}

export { clearSessionRuntime, disposeAgentRuntime, getSessionRuntime, initAgentRuntime }
