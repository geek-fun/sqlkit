import type { AccessDenial, SessionNavHistory, ToolCallArgs } from '@/common'
import type { AgentMessage as AgentApiMessage, AttachedSourceRow, ConfirmationRuleRow } from '@/datasources/agentApi'
import { defineStore } from 'pinia'
import { ulid } from 'ulidx'
import {
  canGoBack,
  canGoForward,
  createSessionNavHistory,
  normalizeCustomTitle,
  parseToolArguments,
  pickNextActiveSessionId,
  pruneSessionNav,
  pushSessionNav,
  stepSessionNav,
} from '@/common'
import { agentApi } from '@/datasources/agentApi'
import { useAppStore } from './appStore'

// ─── Types ───────────────────────────────────────────────────────────────────

export type DataSourcePermissions = {
  manage?: boolean
  read: boolean
  create: boolean
  update: boolean
  delete: boolean
}

export type PermissionsMode = 'Ask' | 'Auto'

export type SourcePermissionsMode = 'inherit' | 'custom'

export type DatabaseSource = {
  kind: 'database'
  sourceId: string
  connectionId: string
  name: string
  databaseType: 'POSTGRESQL' | 'MYSQL' | 'SQLSERVER' | 'SQLITE' | 'DUCKDB' | 'CLICKHOUSE' | 'ORACLE' | 'DB2' | 'H2' | 'SNOWFLAKE' | 'TRINO' | 'PRESTO' | 'COCKROACHDB' | 'REDSHIFT' | 'MARIADB' | 'TIDB' | 'OCEANBASE' | 'OCEANBASE_ORACLE' | 'TDSQL'
  permissions: DataSourcePermissions
}

export type AttachedSource = DatabaseSource

export type SessionSource = {
  sourceId: string
  alias: string
  kind: string
  databaseType: string
  permissions: DataSourcePermissions
  permissionsMode: SourcePermissionsMode
  detached?: boolean
  detachedAt?: number
}

export type RiskLevel = 'safe' | 'elevated' | 'destructive'

export type AgentToolCallStatus = 'pending' | 'confirmed' | 'denied' | 'executing' | 'done' | 'error' | 'interrupted'

export type AgentToolCall = {
  id: string
  toolName: string
  args: ToolCallArgs
  status: AgentToolCallStatus
  result?: string
  resultTruncated?: string
  durationMs?: number
  riskLevel: RiskLevel
  requiresConfirmation: boolean
  denial?: AccessDenial
}

export type AgentMessageRole = 'user' | 'assistant' | 'tool' | 'system'

export type AgentMessageStatus = 'pending' | 'streaming' | 'done' | 'error'

export type CompactionMarker = {
  summary: string
  preTokens: number
  postTokens: number
  trigger: string
}

export type CompactionMarkerInsertPayload = {
  trigger: string
  pre_tokens: number
  post_tokens: number
  removed_count: number
  fallback_keep_pairs?: number
}

export type AgentMessage = {
  id: string
  role: AgentMessageRole
  content: string
  thinking?: string
  thinkingDuration?: number
  status: AgentMessageStatus
  toolCalls?: AgentToolCall[]
  toolCallId?: string
  timestamp: number
  compaction?: CompactionMarker
  compactionInProgress?: boolean
  preparingInProgress?: boolean
}

export type AgentSessionStatus = 'idle' | 'running' | 'waiting_confirmation' | 'blocked' | 'error' | 'stopped'

export type AgentSessionStopReason = 'iteration_cap' | 'wall_clock_budget' | 'token_budget' | 'llm_error'

export type AgentSession = {
  providerUsage?: import('@/datasources/agentApi').ProviderUsage
  outputTruncated?: boolean
  id: string
  title: string
  title_customized: boolean
  archived_at: number | null
  pinned_at: number | null
  sources: SessionSource[]
  permissionsMode: PermissionsMode
  messages: AgentMessage[]
  status: AgentSessionStatus
  stopReason?: AgentSessionStopReason
  stopMessage?: string
  updated_at: number
  created_at: number
  model_id: string
}

export type ConfirmationRule = {
  id?: string
  sessionId: string
  toolName: string
  action: 'allow' | 'deny'
}

export type SessionProgressPhase = 'idle' | 'preparing' | 'iterating' | 'waiting_llm' | 'compacting'

export type SessionProgress = {
  phase: SessionProgressPhase
  iter?: number
  maxIter?: number
  updatedAt: number
}

// ─── Backend Type Mappers ─────────────────────────────────────────────────────

function fromAttachedSourceRow(row: AttachedSourceRow): AttachedSource {
  return {
    kind: 'database',
    sourceId: row.id,
    connectionId: row.connection_id ?? '',
    name: row.alias || row.name,
    databaseType: (row.database_type as DatabaseSource['databaseType']) ?? 'POSTGRESQL',
    permissions: {
      read: true,
      create: false,
      update: false,
      delete: false,
    },
  }
}

function toAttachedSourceFields(source: AttachedSource): Parameters<typeof agentApi.saveAttachedSource> {
  const fields: Parameters<typeof agentApi.saveAttachedSource> = [
    source.sourceId,
    'database',
    source.name,
    source.name,
    source.databaseType,
    undefined,
    undefined,
    source.connectionId,
  ]
  return fields
}

const sourceWrites = new Map<string, Promise<unknown>>()

function serializeSourceWrite<T>(key: string, write: () => Promise<T>) {
  const next = (sourceWrites.get(key) ?? Promise.resolve()).catch(() => {}).then(write)
  sourceWrites.set(key, next)
  return next.finally(() => {
    if (sourceWrites.get(key) === next)
      sourceWrites.delete(key)
  })
}

async function saveAttachedSourceWithFields(source: AttachedSource) {
  await agentApi.saveAttachedSource(...toAttachedSourceFields(source))
}

function fromBackendMessage(row: AgentApiMessage): AgentMessage {
  const base = {
    id: row.id,
    role: row.role as AgentMessageRole,
    status: 'done' as AgentMessageStatus,
    timestamp: new Date(row.created_at).getTime(),
  }

  if (row.role === 'system') {
    try {
      const parsed = JSON.parse(row.content) as {
        _compact_boundary?: boolean
        summary?: string
        pre_tokens?: number
        post_tokens?: number
        trigger?: string
      }
      if (parsed?._compact_boundary) {
        return {
          ...base,
          content: '',
          compaction: {
            summary: parsed.summary ?? '',
            preTokens: parsed.pre_tokens ?? 0,
            postTokens: parsed.post_tokens ?? 0,
            trigger: (parsed.trigger === 'manual'
              ? 'manual'
              : 'auto') as CompactionMarker['trigger'],
          },
        }
      }
    }
    catch { /* fall through */ }
    return { ...base, content: row.content }
  }

  if (row.role === 'tool') {
    try {
      const parsed = JSON.parse(row.content) as { content?: string, tool_call_id?: string }
      return { ...base, content: parsed.content ?? row.content, toolCallId: parsed.tool_call_id }
    }
    catch { /* fall through */ }
    return { ...base, content: row.content }
  }

  if (row.role === 'user') {
    return { ...base, content: row.content }
  }

  // assistant — content is JSON with { content, thinking, tool_calls }
  try {
    const parsed = JSON.parse(row.content) as {
      content?: string | null
      thinking?: string | null
      tool_calls?: Array<{ id: string, function: { name: string, arguments: string } }> | null
    }
    if (
      typeof parsed === 'object'
      && parsed !== null
      && ('content' in parsed || 'thinking' in parsed || 'tool_calls' in parsed)
    ) {
      const toolCalls: AgentToolCall[] = row.tool_calls?.map(tc => ({
        id: tc.id,
        toolName: tc.tool_name,
        args: parseToolArguments(tc.arguments),
        status: tc.status === 'completed'
          ? 'done'
          : tc.status === 'failed' && tc.result
            ? 'error'
            : tc.status === 'denied'
              ? 'denied'
              : 'interrupted',
        result: tc.result ?? undefined,
        denial: tc.denial ?? undefined,
        riskLevel: tc.denial?.action === 'manage' || tc.denial?.action === 'delete'
          ? 'destructive'
          : 'elevated',
        requiresConfirmation: false,
      })) ?? (parsed.tool_calls ?? []).map(tc => ({
        id: tc.id,
        toolName: tc.function?.name ?? '',
        args: parseToolArguments(tc.function?.arguments),
        status: 'interrupted' as AgentToolCallStatus,
        riskLevel: 'elevated' as RiskLevel,
        requiresConfirmation: false,
      }))
      return {
        ...base,
        content: parsed.content ?? '',
        thinking: parsed.thinking ?? undefined,
        toolCalls: toolCalls.length > 0
          ? toolCalls
          : undefined,
      }
    }
  }
  catch {
    const isLlmError = row.role === 'assistant' && row.content.startsWith('LLM HTTP ')
    return {
      ...base,
      status: isLlmError ? 'error' : 'done',
      content: row.content,
    }
  }

  const isLlmError = row.role === 'assistant' && row.content.startsWith('LLM HTTP ')
  return {
    ...base,
    status: isLlmError ? 'error' : 'done',
    content: row.content,
  }
}

function dedupAdjacentCompactions(messages: AgentMessage[]): AgentMessage[] {
  let found = false
  return messages.reduceRight((acc, m) => {
    if (!m.compaction || !found) {
      if (m.compaction)
        found = true
      acc.unshift(m)
    }
    return acc
  }, [] as AgentMessage[])
}

function fullToolResults(messages: AgentMessage[]): Record<string, string> {
  return Object.fromEntries(messages.flatMap(message =>
    (message.toolCalls ?? []).flatMap(call => call.result == null
      ? []
      : [
          [call.id, call.result],
        ]),
  ))
}

function fromConfirmationRuleRow(row: ConfirmationRuleRow): ConfirmationRule {
  return {
    id: row.id,
    sessionId: row.session_id,
    toolName: row.tool_name,
    action: row.action === 'allow'
      ? 'allow'
      : 'deny',
  }
}

// ─── State ───────────────────────────────────────────────────────────────────

type DataStudioStoreState = {
  attachedSources: AttachedSource[]
  sessions: AgentSession[]
  activeSessionId: string | undefined
  navHistory: SessionNavHistory
  sidebarSessionId: string | undefined
  sidebarOpen: boolean
  sessionHistoryRevision: number
  confirmationRules: ConfirmationRule[]
  toolResultFullBodies: Record<string, string>
  sessionErrors: Record<string, string>
  sessionProgress: Record<string, SessionProgress>
  sessionStartTimes: Record<string, number>
  sessionTokenUsage: Record<string, { used: number, capacity: number }>
  sessionActiveTool: Record<string, string | null>
}

// ─── Store ───────────────────────────────────────────────────────────────────

export const useDataStudioStore = defineStore('dataStudio', {
  state: (): DataStudioStoreState => ({
    attachedSources: [],
    sessions: [],
    activeSessionId: undefined,
    navHistory: createSessionNavHistory(),
    sidebarSessionId: undefined,
    sidebarOpen: true,
    sessionHistoryRevision: 0,
    confirmationRules: [],
    toolResultFullBodies: {},
    sessionErrors: {},
    sessionProgress: {},
    sessionStartTimes: {},
    sessionTokenUsage: {},
    sessionActiveTool: {},
  }),
  persist: {
    pick: ['activeSessionId', 'sidebarSessionId', 'sidebarOpen'],
  },

  getters: {
    activeSession: (state): AgentSession | undefined =>
      state.sessions.find(s => s.id === state.activeSessionId),

    activeSidebarSession: (state): AgentSession | undefined =>
      state.sessions.find(s => s.id === state.sidebarSessionId),

    canNavigateBack: (state): boolean => canGoBack(state.navHistory),

    canNavigateForward: (state): boolean => canGoForward(state.navHistory),

    getSessionProgress: state => (sessionId: string): SessionProgress | undefined =>
      state.sessionProgress[sessionId],
  },

  actions: {
    // ── Source Management ──────────────────────────────────────────────────

    async addAttachedSource(source: AttachedSource) {
      await serializeSourceWrite('attached', async () => {
        if (this.attachedSources.some(s => s.sourceId === source.sourceId))
          return
        await saveAttachedSourceWithFields(source)
        this.attachedSources = [...this.attachedSources, source]
      })
    },

    async updateAttachedSource(source: AttachedSource) {
      await serializeSourceWrite('attached', async () => {
        if (!this.attachedSources.some(s => s.sourceId === source.sourceId))
          return
        await saveAttachedSourceWithFields(source)
        this.attachedSources = this.attachedSources.map(s => s.sourceId === source.sourceId
          ? source
          : s)
      })
    },

    async removeAttachedSource(sourceId: string) {
      await serializeSourceWrite('attached', async () => {
        if (!this.attachedSources.some(s => s.sourceId === sourceId))
          return
        await agentApi.deleteAttachedSource(sourceId)
        this.attachedSources = this.attachedSources.filter(s => s.sourceId !== sourceId)
      })
    },

    getAttachedSourceById(sourceId: string): AttachedSource | undefined {
      return this.attachedSources.find(s => s.sourceId === sourceId)
    },

    async loadAttachedSourcesFromDb() {
      try {
        const rows = await agentApi.loadAttachedSources()
        this.attachedSources = rows.map(fromAttachedSourceRow)
      }
      catch (error) {
        console.error('Failed to load attached sources:', error)
        this.attachedSources = []
      }
    },

    async addDatabaseSourceFromConnection(params: {
      connectionId: string
      name: string
      databaseType: DatabaseSource['databaseType']
      permissions: DataSourcePermissions
    }): Promise<DatabaseSource> {
      return serializeSourceWrite('attached', async () => {
        const existing = this.attachedSources.find(s => s.connectionId === params.connectionId)
        const source: DatabaseSource = { kind: 'database', sourceId: existing?.sourceId ?? ulid(), ...params }
        if (!existing) {
          await saveAttachedSourceWithFields(source)
          this.attachedSources = [...this.attachedSources, source]
        }
        return source
      })
    },

    async _changeSessionSources(sessionId: string | undefined, update: (sources: SessionSource[]) => SessionSource[]) {
      if (!sessionId)
        return
      await serializeSourceWrite(`session:${sessionId}`, async () => {
        const session = this.sessions.find(s => s.id === sessionId)
        if (!session || session.archived_at != null)
          return
        const sources = update(session.sources)
        if (sources === session.sources)
          return
        await agentApi.updateSessionMeta(sessionId, JSON.stringify(sources))
        this.sessions = this.sessions.map(s => s.id === sessionId
          ? { ...s, sources }
          : s)
      })
    },

    async attachSourceToActiveSession(sourceId: string, sessionId?: string, permissionsMode: SourcePermissionsMode = 'inherit') {
      const source = this.attachedSources.find(s => s.sourceId === sourceId)
      if (!source)
        return
      await this._changeSessionSources(sessionId ?? this.activeSession?.id, (sources) => {
        if (sources.some(s => s.sourceId === sourceId && !s.detached))
          return sources
        return [
          ...sources.filter(s => s.sourceId !== sourceId),
          {
            sourceId,
            alias: source.name,
            kind: source.kind,
            databaseType: source.databaseType,
            permissions: { ...source.permissions },
            permissionsMode,
          },
        ]
      })
    },

    async detachSourceFromSession(sourceId: string) {
      await this._changeSessionSources(this.activeSession?.id, sources => sources.map(src =>
        src.sourceId === sourceId && !src.detached
          ? {
              ...src,
              detached: true,
              detachedAt: Date.now(),
            }
          : src,
      ))
    },

    async setSessionPermissionsMode(mode: PermissionsMode) {
      const sessionId = this.activeSession?.id
      if (!sessionId)
        return
      await serializeSourceWrite(`session:${sessionId}`, async () => {
        await agentApi.updateSessionMeta(sessionId, undefined, mode)
        this.sessions = this.sessions.map(s => s.id === sessionId
          ? { ...s, permissionsMode: mode }
          : s)
      })
    },

    async updateSessionSourcePermissions(sourceId: string, permissions: DataSourcePermissions) {
      await this._changeSessionSources(this.activeSession?.id, sources => sources.map(src =>
        src.sourceId === sourceId && !src.detached
          ? {
              ...src,
              permissions: { ...permissions },
              permissionsMode: 'custom',
            }
          : src,
      ))
    },

    async updateSessionSourceMode(sourceId: string, permissionsMode: SourcePermissionsMode) {
      await this._changeSessionSources(this.activeSession?.id, sources => sources.map(src =>
        src.sourceId === sourceId && !src.detached
          ? { ...src, permissionsMode }
          : src,
      ))
    },

    // ── Session Management ─────────────────────────────────────────────────

    toggleSidebar() {
      this.sidebarOpen = !this.sidebarOpen
    },

    async createSession(params?: { title?: string, model_id?: string }): Promise<AgentSession> {
      const title = normalizeCustomTitle(params?.title ?? '') ?? ''
      const row = await agentApi.createAgentSession(
        title,
        undefined,
        'Ask',
        params?.model_id ?? null,
        Boolean(title),
      )

      const session: AgentSession = {
        id: row.id, // Use the backend's UUID
        title: row.title,
        title_customized: row.title_customized ?? false,
        pinned_at: row.pinned_at ?? null,
        archived_at: row.archived_at ?? null,
        sources: [],
        permissionsMode: 'Ask',
        messages: [],
        status: 'idle',
        updated_at: row.updated_at,
        created_at: row.created_at,
        model_id: row.model_id ?? '',
      }

      this.sessionHistoryRevision += 1
      this.sessions = [...this.sessions, session]
      this.activeSessionId = session.id
      this.navHistory = pushSessionNav(this.navHistory, session.id, { replaceEmpty: true })
      return session
    },

    setActiveSession(sessionId: string) {
      this.activeSessionId = sessionId
      this.navHistory = pushSessionNav(this.navHistory, sessionId)
    },

    navigateBack(): string | undefined {
      const stepped = stepSessionNav(this.navHistory, -1)
      if (stepped.targetId === undefined)
        return undefined
      this.navHistory = stepped.history
      this.activeSessionId = stepped.targetId
      return stepped.targetId
    },

    navigateForward(): string | undefined {
      const stepped = stepSessionNav(this.navHistory, 1)
      if (stepped.targetId === undefined)
        return undefined
      this.navHistory = stepped.history
      this.activeSessionId = stepped.targetId
      return stepped.targetId
    },

    async getOrCreateSession(sessionId?: string): Promise<AgentSession> {
      if (sessionId) {
        const existing = this.sessions.find(s => s.id === sessionId)
        if (existing) {
          this.setActiveSession(sessionId)
          return existing
        }
      }
      // Return existing active session instead of creating new one
      // Prevents resetting permissionsMode/sources to defaults on sendMessage
      if (this.activeSessionId) {
        const active = this.sessions.find(s => s.id === this.activeSessionId)
        if (active)
          return active
      }
      return await this.createSession()
    },

    async getOrCreateSidebarSession(): Promise<string> {
      if (this.sidebarSessionId && this.sessions.some(s => s.id === this.sidebarSessionId))
        return this.sidebarSessionId

      const row = await agentApi.createAgentSession('', undefined, 'Ask', null)
      const session: AgentSession = {
        id: row.id,
        title: row.title,
        title_customized: row.title_customized ?? false,
        pinned_at: row.pinned_at ?? null,
        archived_at: row.archived_at ?? null,
        sources: [],
        permissionsMode: 'Ask',
        messages: [],
        status: 'idle',
        updated_at: row.updated_at,
        created_at: row.created_at,
        model_id: row.model_id ?? '',
      }
      this.sessionHistoryRevision += 1
      this.sessions = [session, ...this.sessions]
      this.sidebarSessionId = session.id
      return session.id
    },

    // ── Messages ───────────────────────────────────────────────────────────

    /** Find session by ID, or fall back to activeSession. */
    _resolveSession(sessionId?: string): AgentSession | undefined {
      if (sessionId)
        return this.sessions.find(s => s.id === sessionId)
      return this.activeSession
    },

    addMessage(message: Omit<AgentMessage, 'id' | 'timestamp'> & { id?: string, timestamp?: number }, sessionId?: string): AgentMessage {
      const session = this._resolveSession(sessionId)
      if (!session)
        throw new Error('No active session')

      const msg: AgentMessage = {
        id: ulid(),
        timestamp: Date.now(),
        ...message,
      }

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: [...s.messages, msg],
              updated_at: msg.preparingInProgress || msg.compactionInProgress
                || (msg.role === 'assistant' && msg.status === 'streaming' && !msg.content)
                ? s.updated_at
                : Math.max(s.updated_at, msg.timestamp),
            }
          : s,
      )
      return msg
    },

    updateStreamingContent(messageId: string, chunk: string, sessionId?: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: s.messages.map(m =>
                m.id === messageId
                  ? { ...m, content: m.content + chunk }
                  : m,
              ),
            }
          : s,
      )
    },

    updateStreamingThinking(messageId: string, chunk: string, sessionId?: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: s.messages.map(m =>
                m.id === messageId
                  ? { ...m, thinking: (m.thinking ?? '') + chunk }
                  : m,
              ),
            }
          : s,
      )
    },

    setMessageStatus(messageId: string, status: AgentMessageStatus, sessionId?: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: s.messages.map((m) => {
                if (m.id !== messageId)
                  return m
                const thinkingDuration
                  = status === 'done' && m.thinking && m.status === 'streaming'
                    ? Math.round((Date.now() - m.timestamp) / 1000)
                    : m.thinkingDuration
                return { ...m, status, thinkingDuration }
              }),
            }
          : s,
      )
    },

    setMessageToolCalls(messageId: string, toolCalls: AgentToolCall[], sessionId?: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: s.messages.map(m =>
                m.id === messageId
                  ? { ...m, toolCalls }
                  : m,
              ),
            }
          : s,
      )
    },

    updateToolCallStatus(messageId: string, toolCallId: string, status: AgentToolCallStatus, result?: string, durationMs?: number, sessionId?: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      const TOOL_RESULT_PREVIEW_CHARS = 200
      let storedResult = result
      let resultTruncated = false
      let resultFullLength: number | undefined
      if (result !== undefined && result.length > TOOL_RESULT_PREVIEW_CHARS) {
        this.toolResultFullBodies = { ...this.toolResultFullBodies, [toolCallId]: result }
        storedResult = result.slice(0, TOOL_RESULT_PREVIEW_CHARS)
        resultTruncated = true
        resultFullLength = result.length
      }

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: s.messages.map(m =>
                m.id === messageId
                  ? {
                      ...m,
                      toolCalls: m.toolCalls?.map(tc =>
                        tc.id === toolCallId
                          ? {
                              ...tc,
                              status,
                              ...(storedResult !== undefined
                                ? { result: storedResult }
                                : {}),
                              ...(resultTruncated
                                ? { resultTruncated: `Showing first ${TOOL_RESULT_PREVIEW_CHARS} of ${resultFullLength} characters` }
                                : {}),
                              ...(durationMs !== undefined
                                ? { durationMs }
                                : {}),
                            }
                          : tc,
                      ),
                    }
                  : m,
              ),
            }
          : s,
      )
    },

    removeOrphanedStreamingMessages(sessionId?: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: s.messages.filter(
                m => !(m.status === 'streaming' && !m.content && !m.thinking && !m.toolCalls?.length),
              ),
            }
          : s,
      )
    },

    // ── Compaction ─────────────────────────────────────────────────────────

    insertCompactionMarker(marker: CompactionMarker) {
      const session = this.activeSession
      if (!session)
        return

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: [
                ...s.messages,
                {
                  id: ulid(),
                  role: 'system' as const,
                  content: '',
                  status: 'done' as const,
                  timestamp: Date.now(),
                  compaction: marker,
                },
              ],
              updated_at: Date.now(),
            }
          : s,
      )
    },

    replaceCompactionInProgressWithMarker(payload: CompactionMarkerInsertPayload, sessionId: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      const marker: CompactionMarker = {
        summary: `Compacted ${payload.removed_count} messages`,
        preTokens: payload.pre_tokens,
        postTokens: payload.post_tokens,
        trigger: payload.trigger,
      }

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: [
                ...s.messages.filter(m => !m.compactionInProgress),
                {
                  id: ulid(),
                  role: 'system' as const,
                  content: '',
                  status: 'done' as const,
                  timestamp: Date.now(),
                  compaction: marker,
                },
              ],
              updated_at: Date.now(),
            }
          : s,
      )
    },

    // ── Placeholders ───────────────────────────────────────────────────────

    insertPreparingPlaceholder(sessionId: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: [
                ...s.messages,
                {
                  id: ulid(),
                  role: 'system' as const,
                  content: '',
                  status: 'pending' as const,
                  timestamp: Date.now(),
                  preparingInProgress: true,
                },
              ],
            }
          : s,
      )
    },

    removePreparingPlaceholder(sessionId: string) {
      const session = this._resolveSession(sessionId)
      if (!session)
        return

      this.sessions = this.sessions.map(s =>
        s.id === session.id
          ? {
              ...s,
              messages: s.messages.filter(m => !m.preparingInProgress),
            }
          : s,
      )
    },

    // ── Progress ───────────────────────────────────────────────────────────

    setSessionProgress(sessionId: string, progress: Omit<SessionProgress, 'updatedAt'>) {
      this.sessionProgress = {
        ...this.sessionProgress,
        [sessionId]: {
          ...progress,
          updatedAt: Date.now(),
        },
      }
    },

    clearSessionProgress(sessionId: string) {
      const { [sessionId]: _removed, ...rest } = this.sessionProgress
      this.sessionProgress = rest
    },

    setSessionTokenUsage(sessionId: string, used: number, capacity: number) {
      this.sessionTokenUsage = {
        ...this.sessionTokenUsage,
        [sessionId]: { used, capacity },
      }
    },

    setSessionActiveTool(sessionId: string, toolName: string | null) {
      this.sessionActiveTool = {
        ...this.sessionActiveTool,
        [sessionId]: toolName,
      }
    },

    // ── Status ─────────────────────────────────────────────────────────────

    updateSessionOutput(sessionId: string, output: Pick<AgentSession, 'providerUsage' | 'outputTruncated'>) {
      this.sessions = this.sessions.map(session => session.id === sessionId
        ? {
            ...session,
            ...output,
          }
        : session)
    },

    setSessionStatus(sessionId: string, status: AgentSessionStatus) {
      this.sessions = this.sessions.map(s =>
        s.id === sessionId
          ? {
              ...s,
              status,
            }
          : s,
      )
      if (status === 'running') {
        this.sessionStartTimes = {
          ...this.sessionStartTimes,
          [sessionId]: Date.now(),
        }
      }
      if (status !== 'error') {
        const { [sessionId]: _removed, ...rest } = this.sessionErrors
        this.sessionErrors = rest
      }
      if (status === 'idle' || status === 'stopped' || status === 'error') {
        this.clearSessionProgress(sessionId)
        this.removePreparingPlaceholder(sessionId)
        const { [sessionId]: _st, ...restStart } = this.sessionStartTimes
        this.sessionStartTimes = restStart
        const { [sessionId]: _tu, ...restToken } = this.sessionTokenUsage
        this.sessionTokenUsage = restToken
        const { [sessionId]: _at, ...restTool } = this.sessionActiveTool
        this.sessionActiveTool = restTool
      }
    },

    setSessionError(sessionId: string, error: string) {
      this.sessionErrors = { ...this.sessionErrors, [sessionId]: error }
    },

    clearSessionError(sessionId: string) {
      const { [sessionId]: _removed, ...rest } = this.sessionErrors
      this.sessionErrors = rest
    },

    getSessionError(sessionId: string): string | undefined {
      return this.sessionErrors[sessionId]
    },

    setSessionStopped(sessionId: string, reason: AgentSessionStopReason, message?: string) {
      this.sessions = this.sessions.map(s =>
        s.id === sessionId
          ? {
              ...s,
              status: 'stopped',
              stopReason: reason,
              stopMessage: message,
            }
          : s,
      )
    },

    clearSessionStop(sessionId: string) {
      this.sessions = this.sessions.map(s =>
        s.id === sessionId
          ? {
              ...s,
              outputTruncated: false,
              stopReason: undefined,
              stopMessage: undefined,
            }
          : s,
      )
    },

    async setSessionModelId(sessionId: string, modelId: string) {
      this.sessions = this.sessions.map(s =>
        s.id === sessionId
          ? {
              ...s,
              model_id: modelId,
            }
          : s,
      )
      await agentApi.updateSessionMeta(sessionId, undefined, undefined, modelId).catch(e =>
        console.warn('[persist] updateSessionMeta failed:', e),
      )
    },

    // ── Data Loading ───────────────────────────────────────────────────────

    async reloadSessionMessages(sessionId: string) {
      try {
        const rows = await agentApi.loadSessionMessages(sessionId)
        const messages = dedupAdjacentCompactions(rows.map(fromBackendMessage))
        this.toolResultFullBodies = {
          ...this.toolResultFullBodies,
          ...fullToolResults(messages),
        }
        this.sessions = this.sessions.map(s =>
          s.id === sessionId
            ? {
                ...s,
                messages,
              }
            : s,
        )
      }
      catch (error) {
        console.error(`Failed to reload messages for session ${sessionId}:`, error)
      }
    },

    async loadConfirmationRulesFromDb(sessionId: string) {
      try {
        const rows = await agentApi.loadConfirmationRules(sessionId)
        this.confirmationRules = [
          ...this.confirmationRules.filter(rule => rule.sessionId !== sessionId),
          ...rows.map(fromConfirmationRuleRow),
        ]
      }
      catch (error) {
        console.error('Failed to load confirmation rules:', error)
        this.confirmationRules = this.confirmationRules.filter(rule => rule.sessionId !== sessionId)
      }
    },

    findConfirmationRule(sessionId: string, toolName: string): ConfirmationRule | undefined {
      return this.confirmationRules.find(
        r => r.sessionId === sessionId && r.toolName === toolName,
      )
    },

    async addConfirmationRule(rule: ConfirmationRule) {
      const row = await agentApi.saveConfirmationRule(
        rule.sessionId,
        rule.toolName,
        rule.action,
      )
      this.confirmationRules = [
        ...this.confirmationRules.filter(r => r.sessionId !== rule.sessionId || r.toolName !== rule.toolName),
        fromConfirmationRuleRow(row),
      ]
    },

    async removeConfirmationRule(ruleId: string) {
      await agentApi.deleteConfirmationRule(ruleId)
      this.confirmationRules = this.confirmationRules.filter(r => r.id !== ruleId)
    },

    discardUnsentMessage(sessionId: string, messageId: string, previousUpdatedAt: number) {
      this.sessions = this.sessions.map((session) => {
        if (session.id !== sessionId)
          return session
        const unsent = session.messages.find(message => message.id === messageId)
        if (!unsent)
          return session
        const messages = session.messages.filter(message => message.id !== messageId)
        const updatedAt = session.updated_at === unsent.timestamp
          ? messages.reduce((latest, message) => message.preparingInProgress || message.compactionInProgress
              ? latest
              : Math.max(latest, message.timestamp), previousUpdatedAt)
          : session.updated_at
        return { ...session, messages, updated_at: updatedAt }
      })
    },

    // ── Session Lifecycle ──────────────────────────────────────────────────

    async clearSession(sessionId: string) {
      await agentApi.clearAgentSessionMessages(sessionId)
      this.sessionHistoryRevision += 1
      const session = this.sessions.find(s => s.id === sessionId)
      const toolCallIds = (session?.messages ?? []).flatMap(m =>
        (m.toolCalls ?? []).map(tc => tc.id),
      )
      this.sessions = this.sessions.map(s =>
        s.id === sessionId
          ? {
              ...s,
              messages: [],
              providerUsage: undefined,
              outputTruncated: false,
              title: s.title_customized ? s.title : '',
              updated_at: Date.now(),
              status: 'idle',
              stopReason: undefined,
              stopMessage: undefined,
            }
          : s,
      )
      this.clearSessionError(sessionId)
      this.clearSessionProgress(sessionId)
      if (toolCallIds.length > 0) {
        const next = { ...this.toolResultFullBodies }
        toolCallIds.forEach(id => delete next[id])
        this.toolResultFullBodies = next
      }
    },

    async renameSession(sessionId: string, input: string, customized = true): Promise<boolean> {
      const session = this.sessions.find(s => s.id === sessionId)
      const title = customized
        ? normalizeCustomTitle(input)
        : input.trim()
      if (!title || !session || (!customized && session.title_customized))
        return false

      const saved = await agentApi.renameAgentSession(sessionId, title, customized)
      const current = this.sessions.find(s => s.id === sessionId)
      if (!saved || !current || (!customized && current.title_customized))
        return false

      this.sessionHistoryRevision += 1
      this.sessions = this.sessions.map(s =>
        s.id === sessionId
          ? { ...s, title: saved, title_customized: customized }
          : s,
      )
      return true
    },

    async togglePinSession(sessionId: string) {
      const session = this.sessions.find(s => s.id === sessionId)
      if (!session || session.archived_at != null)
        return

      const pinnedAt = await agentApi.setSessionPinned(sessionId, session.pinned_at == null)
      this.sessionHistoryRevision += 1
      this.sessions = this.sessions.map(s =>
        s.id === sessionId && s.archived_at == null
          ? { ...s, pinned_at: pinnedAt }
          : s,
      )
    },

    async archiveSession(sessionId: string) {
      const archivedAt = await agentApi.setSessionArchived(sessionId, true)
      this.sessionHistoryRevision += 1
      this.sessions = this.sessions.map(s =>
        s.id === sessionId
          ? {
              ...s,
              archived_at: archivedAt,
              pinned_at: null,
              status: s.status === 'running' || s.status === 'waiting_confirmation'
                ? 'idle'
                : s.status,
            }
          : s,
      )
      this.clearSessionProgress(sessionId)
      this.removePreparingPlaceholder(sessionId)
      if (this.activeSessionId === sessionId) {
        this.activeSessionId = pickNextActiveSessionId(this.sessions)
        if (this.activeSessionId !== undefined)
          this.navHistory = pushSessionNav(this.navHistory, this.activeSessionId)
      }
      if (this.sidebarSessionId === sessionId)
        this.sidebarSessionId = undefined
    },

    async unarchiveSession(sessionId: string) {
      const archivedAt = await agentApi.setSessionArchived(sessionId, false)
      this.sessionHistoryRevision += 1
      this.sessions = this.sessions.map(s =>
        s.id === sessionId
          ? { ...s, archived_at: archivedAt }
          : s,
      )
    },

    async purgeExpiredArchivedSessions(): Promise<string[]> {
      const retentionDays = await useAppStore().readArchiveRetentionDays()
      if (!Number.isInteger(retentionDays) || retentionDays <= 0 || retentionDays > 0xFFFFFFFF)
        return []
      const ids = await agentApi.purgeExpiredArchivedSessions(retentionDays)
      if (ids.length)
        this.removeSessionsFromHistory(ids)
      return ids
    },

    removeSessionsFromHistory(ids: string[]) {
      const removed = new Set(ids)
      this.sessionHistoryRevision += 1
      this.sessions = this.sessions.filter(s => !removed.has(s.id))
      this.confirmationRules = this.confirmationRules.filter(rule => !removed.has(rule.sessionId))
      ids.forEach((id) => {
        this.clearSessionError(id)
        this.clearSessionProgress(id)
      })
      if (this.activeSessionId && removed.has(this.activeSessionId))
        this.activeSessionId = pickNextActiveSessionId(this.sessions)
      this.navHistory = pruneSessionNav(
        this.navHistory,
        new Set(this.sessions.map(s => s.id)),
        this.activeSessionId,
      )
      if (this.sidebarSessionId && removed.has(this.sidebarSessionId))
        this.sidebarSessionId = undefined
    },

    async loadSessions(): Promise<void> {
      const revision = this.sessionHistoryRevision
      try {
        const backendSessions = await agentApi.loadAgentSessions()
        const loaded = await Promise.all(
          backendSessions.map(async (s) => {
            const backendMessages = await agentApi.loadSessionMessages(s.id).catch(
              () => [] as AgentApiMessage[],
            )
            const messages: AgentMessage[] = dedupAdjacentCompactions(
              backendMessages.map(fromBackendMessage),
            )
            const sources: SessionSource[] = (() => {
              try {
                return s.sources
                  ? JSON.parse(s.sources)
                  : []
              }
              catch {
                return []
              }
            })()
            return {
              id: s.id,
              title: s.title,
              title_customized: s.title_customized ?? false,
              pinned_at: s.pinned_at ?? null,
              archived_at: s.archived_at ?? null,
              sources,
              permissionsMode: (s.permissions_mode as PermissionsMode) ?? 'Ask',
              messages,
              status: (s.status as AgentSessionStatus) ?? 'idle',
              updated_at: s.updated_at,
              created_at: s.created_at,
              model_id: s.model_id ?? '',
            } satisfies AgentSession
          }),
        )
        if (revision !== this.sessionHistoryRevision)
          return this.loadSessions()

        const canKeepArchive = this.activeSession?.archived_at != null
        this.sessionHistoryRevision += 1
        this.sessions = loaded.filter(s => s.id !== '')
        this.toolResultFullBodies = fullToolResults(this.sessions.flatMap(session => session.messages))
        const stillValid = this.sessions.some(s =>
          s.id === this.activeSessionId && (s.archived_at == null || canKeepArchive),
        )
        if (!stillValid)
          this.activeSessionId = pickNextActiveSessionId(this.sessions)
        this.navHistory = pruneSessionNav(
          this.navHistory,
          new Set(this.sessions.map(s => s.id)),
          this.activeSessionId,
        )
        if (this.sidebarSessionId && !this.sessions.some(s => s.id === this.sidebarSessionId))
          this.sidebarSessionId = undefined
      }
      catch (error) {
        console.error('Failed to load sessions:', error)
      }
    },

    async removeSession(sessionId: string) {
      await agentApi.deleteAgentSession(sessionId)
      this.removeSessionsFromHistory([sessionId])
    },
  },
})
