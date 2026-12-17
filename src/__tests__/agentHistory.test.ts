import { createPinia, setActivePinia } from 'pinia'
import { agentApi } from '@/datasources/agentApi'
import { storeApi } from '@/datasources/storeApi'
import { useDataStudioStore } from '@/store/dataStudioStore'

jest.mock('@/datasources/agentApi', () => ({
  agentApi: {
    loadSessionMessages: jest.fn(),
    updateSessionMeta: jest.fn(),
    loadConfirmationRules: jest.fn(),
    loadAgentSessions: jest.fn(),
    purgeExpiredArchivedSessions: jest.fn(),
  },
}))

jest.mock('@/datasources/storeApi', () => ({
  storeApi: {
    getSecret: jest.fn(),
  },
}))

const denial = {
  kind: 'permission' as const,
  source: 'connection' as const,
  connectionId: 'db',
  action: 'manage' as const,
  message: 'Manage denied',
}
const rows = [
  {
    id: 'assistant',
    session_id: 'chat',
    role: 'assistant',
    created_at: '2026-10-27T00:00:00Z',
    content: JSON.stringify({ content: '', tool_calls: [] }),
    tool_calls: [
      {
        id: 'success',
        tool_name: 'query',
        arguments: '{}',
        status: 'completed',
        result: 'One row',
      },
      {
        id: 'failure',
        tool_name: 'write',
        arguments: '{}',
        status: 'failed',
        result: 'Database error',
      },
      {
        id: 'blocked',
        tool_name: 'ddl',
        arguments: '{}',
        status: 'denied',
        result: denial.message,
        denial,
      },
      {
        id: 'rejected',
        tool_name: 'delete',
        arguments: '{}',
        status: 'denied',
        result: 'Rejected',
        denial: { ...denial, kind: 'user' as const },
      },
      {
        id: 'unfinished',
        tool_name: 'write',
        arguments: '{}',
        status: 'approved',
      },
    ],
  },
  {
    id: 'tool-result',
    session_id: 'chat',
    role: 'tool',
    created_at: '2026-10-27T00:00:01Z',
    content: JSON.stringify({ tool_call_id: 'blocked', content: denial.message }),
  },
]

describe('agent history outcomes', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    jest.clearAllMocks()
    jest.mocked(agentApi.loadSessionMessages).mockResolvedValue(rows)
    jest.mocked(agentApi.loadAgentSessions).mockResolvedValue([
      {
        id: 'chat',
        title: 'Chat',
        status: 'blocked',
        sources: '[]',
        permissions_mode: 'Auto',
        model_id: '',
        created_at: Date.parse('2026-10-27T00:00:00Z'),
        updated_at: Date.parse('2026-10-27T00:00:01Z'),
        pinned_at: null,
        archived_at: null,
        title_customized: false,
      },
    ])
  })

  it('restores successes, failures, rejections and blocked state after reopening', async () => {
    const store = useDataStudioStore()
    await store.loadSessions()
    const session = store.sessions[0]
    expect(session.status).toBe('blocked')
    expect(session.messages[0].toolCalls?.map(call => call.status)).toEqual([
      'done',
      'error',
      'denied',
      'denied',
      'interrupted',
    ])
    expect(session.messages[0].toolCalls?.[2]).toMatchObject({ result: denial.message, denial, requiresConfirmation: false })
    expect(session.messages[0].toolCalls?.[3].denial?.kind).toBe('user')
    expect(session.messages[1].toolCallId).toBe('blocked')
    expect(session.messages[1].content).toBe(denial.message)
    expect(store.toolResultFullBodies.success).toBe('One row')
    store.toolResultFullBodies = {}
    const timestamp = store.sessions[0].updated_at
    await store.reloadSessionMessages('chat')
    expect(store.sessions[0].messages[0].toolCalls?.[2].denial).toEqual(denial)
    expect(store.sessions[0].updated_at).toBe(timestamp)
    expect(store.toolResultFullBodies.success).toBe('One row')
  })

  it('keeps other sessions’ rules and treats unrecognized actions as denials', async () => {
    const store = useDataStudioStore()
    store.confirmationRules = [
      { sessionId: 'other', toolName: 'read', action: 'allow' },
    ]
    jest.mocked(agentApi.loadConfirmationRules).mockResolvedValueOnce([
      {
        id: 'r',
        session_id: 'chat',
        tool_name: 'read',
        action: 'unexpected',
        created_at: 1,
      },
    ])
    await store.loadConfirmationRulesFromDb('chat')
    expect(store.findConfirmationRule('chat', 'read')?.action).toBe('deny')
    expect(store.findConfirmationRule('other', 'read')?.action).toBe('allow')
  })

  it('serializes source edits against the original conversation and recovers from a failed write', async () => {
    const store = useDataStudioStore()
    await store.loadSessions()
    store.sessions = [
      ...store.sessions,
      { ...store.sessions[0], id: 'other' },
    ]
    store.activeSessionId = 'chat'
    store.attachedSources = ['a', 'b'].map(sourceId => ({
      sourceId,
      name: sourceId,
      databaseType: 'MYSQL',
      kind: 'database',
      connectionId: sourceId,
      permissions: {
        read: true,
        create: false,
        update: false,
        delete: false,
      },
    }))
    let finish!: () => void
    const write = jest.mocked(agentApi.updateSessionMeta)
    write.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finish = resolve
    }))
    const first = store.attachSourceToActiveSession('a')
    const second = store.attachSourceToActiveSession('b')
    store.activeSessionId = 'other'
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(write).toHaveBeenCalledTimes(1)
    expect(store.sessions[0].sources).toEqual([])
    finish()
    await Promise.all([first, second])
    expect(write.mock.calls.map(([id]) => id)).toEqual(['chat', 'chat'])
    expect(store.sessions[0].sources.map(s => s.sourceId)).toEqual(['a', 'b'])
    expect(store.sessions[1].sources).toEqual([])
    store.activeSessionId = 'chat'
    write.mockRejectedValueOnce(new Error('storage busy'))
    await expect(store.detachSourceFromSession('a')).rejects.toThrow('storage busy')
    expect(store.sessions[0].sources[0].detached).toBeUndefined()
    await store.detachSourceFromSession('a')
    expect(store.sessions[0].sources[0].detached).toBe(true)
  })

  it('skips automatic deletion when the saved policy is Never or settings cannot be read', async () => {
    const store = useDataStudioStore()
    jest.mocked(storeApi.getSecret).mockResolvedValueOnce({
      chat: { archiveRetentionDays: 0 },
    } as never)
    await expect(store.purgeExpiredArchivedSessions()).resolves.toEqual([])
    jest.mocked(storeApi.getSecret).mockRejectedValueOnce(new Error('Settings unavailable'))
    await expect(store.purgeExpiredArchivedSessions()).rejects.toThrow('Settings unavailable')
    expect(agentApi.purgeExpiredArchivedSessions).not.toHaveBeenCalled()
  })

  it('reloads a stale session snapshot after an archive is purged', async () => {
    const store = useDataStudioStore()
    const archived = [
      {
        id: 'chat',
        title: 'Chat',
        status: 'idle',
        sources: '[]',
        permissions_mode: 'Ask',
        model_id: null,
        created_at: 100,
        updated_at: 200,
        pinned_at: null,
        archived_at: 300,
        title_customized: false,
      },
    ]
    jest.mocked(agentApi.loadAgentSessions).mockResolvedValueOnce(archived).mockResolvedValueOnce([])
    let finishHydration!: (_messages: typeof rows) => void
    jest.mocked(agentApi.loadSessionMessages).mockReturnValueOnce(
      new Promise((resolve) => { finishHydration = resolve }),
    )
    jest.mocked(agentApi.purgeExpiredArchivedSessions).mockResolvedValueOnce(['chat'])
    jest.mocked(storeApi.getSecret).mockResolvedValueOnce({
      chat: { archiveRetentionDays: 7 },
    } as never)
    const loading = store.loadSessions()
    await Promise.resolve()
    expect(agentApi.loadSessionMessages).toHaveBeenCalledWith('chat')
    await store.purgeExpiredArchivedSessions()
    finishHydration(rows)
    await loading
    expect(agentApi.purgeExpiredArchivedSessions).toHaveBeenCalledWith(7)
    expect(agentApi.loadAgentSessions).toHaveBeenCalledTimes(2)
    expect(store.sessions).toEqual([])
  })

  it('never presents a legacy call with no recorded outcome as successful', async () => {
    jest.mocked(agentApi.loadSessionMessages).mockResolvedValue([
      {
        ...rows[0],
        tool_calls: undefined,
        content: JSON.stringify({
          content: '',
          tool_calls: [
            {
              id: 'unknown',
              function: { name: 'write', arguments: '{}' },
            },
          ],
        }),
      },
    ])
    const store = useDataStudioStore()
    await store.loadSessions()
    expect(store.sessions[0].messages[0].toolCalls?.[0].status).toBe('interrupted')
  })
})
