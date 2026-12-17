import type { AgentToolCall } from '@/store/dataStudioStore'
import { disposeAgentRuntime, initAgentRuntime } from '@/composables/agentRuntime'

const mockHandlers: Record<string, (payload: any) => void> = {}
const mockConfirm = jest.fn().mockResolvedValue(undefined)
const mockSession = {
  id: 'chat',
  permissionsMode: 'Auto',
  messages: [
    {
      id: 'assistant',
      role: 'assistant',
      status: 'streaming',
      toolCalls: [] as AgentToolCall[],
    },
  ],
}
const mockStore = {
  clearSessionStop: jest.fn(),
  setSessionStopped: jest.fn(),
  clearSessionError: jest.fn(),
  setSessionError: jest.fn(),
  sessions: [mockSession],
  removePreparingPlaceholder: jest.fn(),
  setSessionActiveTool: jest.fn(),
  setSessionStatus: jest.fn(),
  updateToolCallStatus: jest.fn(),
  findConfirmationRule: jest.fn(),
  setMessageStatus: jest.fn(),
  clearSessionProgress: jest.fn(),
  removeOrphanedStreamingMessages: jest.fn(),
  setMessageToolCalls: jest.fn((messageId: string, calls: AgentToolCall[], _sessionId: string) => {
    mockSession.messages = mockSession.messages.map(message => message.id === messageId
      ? { ...message, toolCalls: calls }
      : message)
  }),
}

jest.mock('@/store/dataStudioStore', () => ({
  useDataStudioStore: () => mockStore,
}))
jest.mock('@/datasources/agentApi', () => {
  const register = (name: string) => async (handler: (payload: any) => void) => {
    mockHandlers[name] = handler
    return () => undefined
  }
  const api = {
    onAgentContextUsage: register('onAgentContextUsage'),
    onAgentLoopCompacting: register('onAgentLoopCompacting'),
    onAgentLoopDelta: register('onAgentLoopDelta'),
    onAgentLoopDone: register('onAgentLoopDone'),
    onAgentLoopError: register('onAgentLoopError'),
    onAgentLoopIteration: register('onAgentLoopIteration'),
    onAgentLoopStepDone: register('onAgentLoopStepDone'),
    onAgentLoopStopped: register('onAgentLoopStopped'),
    onAgentLoopSummaryInjected: register('onAgentLoopSummaryInjected'),
    onAgentLoopThinkingDelta: register('onAgentLoopThinkingDelta'),
    onAgentLoopToolCall: register('onAgentLoopToolCall'),
    onAgentLoopToolResult: register('onAgentLoopToolResult'),
    onAgentLoopBlocked: register('onAgentLoopBlocked'),
    onAgentLoopToolRetry: register('onAgentLoopToolRetry'),
    onAgentLoopWaitingLlm: register('onAgentLoopWaitingLlm'),
    onAgentLoopUsage: register('onAgentLoopUsage'),
    onAgentOutputTruncated: register('onAgentOutputTruncated'),
    onAgentLoopWarning: register('onAgentLoopWarning'),
    confirmToolCall: (...args: unknown[]) => mockConfirm(...args),
  }
  return { ...api, agentApi: api }
})

const call = (confirmation_required?: boolean) => ({
  session_id: 'chat',
  tool_call_id: 'call',
  tool_name: 'update',
  arguments: { value: 1 },
  risk_level: 'elevated',
  confirmation_required,
})

describe('agent permission events', () => {
  beforeEach(async () => {
    jest.useFakeTimers()
    mockSession.messages = [
      {
        id: 'assistant',
        role: 'assistant',
        status: 'streaming',
        toolCalls: [],
      },
    ]
    jest.clearAllMocks()
    mockStore.findConfirmationRule.mockReturnValue(undefined)
    await initAgentRuntime()
  })
  afterEach(() => {
    disposeAgentRuntime()
    jest.useRealTimers()
  })

  it('clears preparing and interrupts outstanding tool calls on error', () => {
    mockHandlers.onAgentLoopToolCall(call(false))
    mockHandlers.onAgentLoopError({ session_id: 'chat', error: 'offline' })
    expect(mockStore.removePreparingPlaceholder).toHaveBeenCalledWith('chat')
    expect(mockSession.messages[0].toolCalls[0].status).toBe('interrupted')
    expect(mockStore.setSessionError).toHaveBeenCalledWith('chat', 'offline')
    expect(jest.getTimerCount()).toBe(0)
  })

  it('separates user cancellation from a budget stop', () => {
    mockHandlers.onAgentLoopToolCall(call(true))
    mockHandlers.onAgentLoopStopped({ session_id: 'chat', reason: 'cancelled', message: 'Stopped by user.' })
    mockHandlers.onAgentLoopDone({ session_id: 'chat' })
    expect(mockStore.setSessionStopped).not.toHaveBeenCalled()
    expect(mockStore.clearSessionStop).toHaveBeenCalledWith('chat')
    expect(mockSession.messages[0].toolCalls[0].status).toBe('interrupted')
  })

  it('records provider usage and truncation for the addressed session', () => {
    const usage = { input_tokens: 23, output_tokens: 9 }
    mockHandlers.onAgentLoopUsage({ session_id: 'chat', usage })
    mockHandlers.onAgentOutputTruncated({ session_id: 'chat' })
    expect(mockSession).toMatchObject({ providerUsage: usage, outputTruncated: true })
  })

  it('honors current host confirmation requirements over stale frontend Auto and allow rules', () => {
    mockStore.findConfirmationRule.mockReturnValue({ action: 'allow' })
    mockHandlers.onAgentLoopToolCall(call(true))
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockSession.messages[0].toolCalls[0].status).toBe('pending')
    expect(mockStore.setSessionStatus).toHaveBeenCalledWith('chat', 'waiting_confirmation')
  })

  it('reopens one queued call for approval without duplicating it or keeping its execution timer', () => {
    mockHandlers.onAgentLoopToolCall(call(false))
    expect(mockConfirm).toHaveBeenCalledWith('call', true)
    mockConfirm.mockClear()
    mockHandlers.onAgentLoopToolCall(call(true))
    expect(mockSession.messages[0].toolCalls).toHaveLength(1)
    expect(mockSession.messages[0].toolCalls[0].requiresConfirmation).toBe(true)
    jest.advanceTimersByTime(61_000)
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockStore.updateToolCallStatus).not.toHaveBeenCalled()
  })

  it('renders a preflight denial without requesting confirmation', () => {
    mockHandlers.onAgentLoopToolResult({
      ...call(),
      denied: true,
      error: true,
      envelope: { summary: 'Read access denied' },
    })
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockSession.messages[0].toolCalls).toHaveLength(1)
    expect(mockSession.messages[0].toolCalls[0]).toMatchObject({ status: 'denied', result: 'Read access denied', requiresConfirmation: false })
  })

  it('reports execution-time revocation as denial', () => {
    mockHandlers.onAgentLoopToolCall(call(false))
    mockHandlers.onAgentLoopToolResult({
      ...call(),
      denied: true,
      error: true,
      envelope: { summary: 'Permission revoked' },
    })
    expect(mockStore.updateToolCallStatus).toHaveBeenCalledWith('assistant', 'call', 'denied', 'Permission revoked', undefined, 'chat')
  })

  it('retains the denial source and pauses without converting it to a session error', () => {
    const denial = {
      kind: 'permission',
      source: 'connection',
      connectionId: 'db',
      action: 'manage',
      message: 'Manage denied',
    }
    mockHandlers.onAgentLoopToolResult({
      ...call(),
      denied: true,
      denial,
      envelope: { summary: denial.message },
    })
    expect(mockSession.messages[0].toolCalls[0].denial).toEqual(denial)
    mockHandlers.onAgentLoopBlocked({ session_id: 'chat', tool_call_id: 'call', denial })
    expect(mockStore.setSessionStatus).toHaveBeenCalledWith('chat', 'blocked')
    expect(mockStore.setMessageStatus).toHaveBeenCalledWith('assistant', 'done', 'chat')
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockStore.setSessionStatus).not.toHaveBeenCalledWith('chat', 'error')
  })

  it('retains existing confirmation behavior for runtimes without host metadata', () => {
    mockHandlers.onAgentLoopToolCall({
      ...call(),
      risk_level: 'destructive',
    })
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockSession.messages[0].toolCalls[0].requiresConfirmation).toBe(true)
  })

  it('settles other queued calls when a permission block pauses the run', () => {
    mockHandlers.onAgentLoopToolCall(call(false))
    mockHandlers.onAgentLoopBlocked({ session_id: 'chat', tool_call_id: 'blocked' })
    expect(mockSession.messages[0].toolCalls[0].status).toBe('interrupted')
    jest.advanceTimersByTime(61_000)
    expect(mockStore.updateToolCallStatus).not.toHaveBeenCalled()
  })
})
