import type { ComputedRef, Ref } from 'vue'
import type { ToolDefinition, ToolMetadata } from '@/datasources/agentApi'
import type { ChatRuntimeConfig, LlmProvider, ModelRef } from '@/store/appStore'
import type { AgentToolCall, AgentToolCallStatus, ConfirmationRule } from '@/store/dataStudioStore'
import type { ChatContextConfig, ChatMessage, ChatMessageStatus, ChatPermissions, ChatSession, ChatSessionStatus, SendMessageOptions } from '@/types/chat'
import { ulid } from 'ulidx'
import { computed, ref } from 'vue'
import { assembleSystemPrompt, buildAgentModeInstructions, buildAgentPermissionInstructions, deriveSessionTitle, shouldAutoDeriveTitle } from '@/common'
import { providerCustomHeaders } from '@/common/llmProviders'
import { agentApi } from '@/datasources/agentApi'
import { useConnectionStore } from '@/store/connectionStore'
import { useDataStudioStore } from '@/store/dataStudioStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { initAgentRuntime } from './agentRuntime'

// ─── Types ───────────────────────────────────────────────────────────────────

export type SessionRuntime = {
  assistantMessageId?: string
  tools: ToolDefinition[]
  toolMetadata: Record<string, ToolMetadata>
}

export type UseChatAgentConfig = {
  feature: 'sidebarAssistant' | 'dataStudio'
  sessionStore: {
    sessions: Ref<Array<ChatSession>>
    activeSessionId: Ref<string | null>
    activeSession: ComputedRef<ChatSession | undefined>
    addMessage: (sessionId: string, message: ChatMessage) => void
    updateStreamingContent: (sessionId: string, messageId: string, chunk: string) => void
    updateStreamingThinking: (sessionId: string, messageId: string, chunk: string) => void
    setMessageStatus: (sessionId: string, messageId: string, status: ChatMessageStatus) => void
    setMessageToolCalls: (sessionId: string, messageId: string, toolCalls: Array<AgentToolCall>) => void
    removeOrphanedStreamingMessages: (sessionId: string, finalizedMessageId: string) => void
    updateToolCallStatus: (messageId: string, toolCallId: string, status: AgentToolCallStatus, result?: string, durationMs?: number, sessionId?: string) => void
    setSessionStatus: (sessionId: string, status: ChatSessionStatus) => void
    setSessionStopped?: (sessionId: string, reason: string, message?: string) => void
    clearSessionStop?: (sessionId: string) => void
    setSessionSchema?: (sessionId: string, schema: string) => void
    clearSession: (sessionId: string) => void
    getOrCreateSession: (sessionId?: string) => string | Promise<string>
    reloadSessionMessages: (sessionId: string) => void
  }
  contextProvider?: () => ChatContextConfig
  confirmationRules?: Ref<Array<ConfirmationRule>>
  addConfirmationRule?: (rule: ConfirmationRule) => Promise<void> | void
  findConfirmationRule?: (sessionId: string, toolName: string) => ConfirmationRule | undefined
  autoMode?: Ref<boolean>
}

function providerSettings(provider: LlmProvider, model: ModelRef, chat: ChatRuntimeConfig) {
  return {
    provider: provider.kind || provider.name,
    apiCompatibility: provider.apiCompatibility,
    model: model.label,
    apiKey: provider.apiKey ?? '',
    baseUrl: provider.baseUrl,
    customHeaders: providerCustomHeaders(provider),
    httpProxy: provider.proxy || undefined,
    proxyMode: provider.proxyMode ?? 'none',
    contextWindowOverride: provider.contextWindowOverride,
    maxIterations: chat.maxIterations,
    autoCompact: chat.autoCompact,
    wallClockBudgetMin: chat.wallClockBudgetMin,
    tokenBudget: chat.tokenBudget,
  }
}

// ─── Module-level Runtime Cache ──────────────────────────────────────────────

const sessionRuntimes = ref<Record<string, SessionRuntime>>({})

function getSessionRuntime(sessionId: string): SessionRuntime | undefined {
  return sessionRuntimes.value[sessionId]
}

function clearSessionRuntime(sessionId: string) {
  const { [sessionId]: _removed, ...rest } = sessionRuntimes.value
  sessionRuntimes.value = rest
}

// ─── Database-specific Knowledge Blocks ──────────────────────────────────────

type DatabaseKnowledgeMap = Record<string, string[]>

const DATABASE_KNOWLEDGE: DatabaseKnowledgeMap = {
  POSTGRESQL: [
    'PostgreSQL knowledge:',
    '- Uses standard SQL with extensions (JSON/JSONB, arrays, full-text search, PostGIS)',
    '- Supports schemas (public by default), transactions, CTEs, window functions, recursive queries',
    '- String concatenation: || operator (not +)',
    '- ILIKE for case-insensitive matching, SIMILAR TO for regex patterns',
    '- LIMIT/OFFSET for pagination (also supports FETCH FIRST/FETCH NEXT)',
    '- RETURNING clause for INSERT/UPDATE/DELETE to return affected rows',
    '- SERIAL/BIGSERIAL for auto-increment columns; GENERATED AS IDENTITY (preferred)',
    '- ON CONFLICT DO UPDATE/DO NOTHING for upsert behavior',
    '- EXPLAIN ANALYZE for query execution plans',
    '- Supports partial, unique, and expression-based indexes',
    '- DISTINCT ON for deduplication per column',
  ],
  MYSQL: [
    'MySQL knowledge:',
    '- Uses standard SQL with some variations',
    '- Backtick quoting for identifiers: `column_name` (also double quotes in sql_mode)',
    '- LIMIT/OFFSET for pagination',
    '- CONCAT() function for string concatenation (not ||, except when sql_mode=PIPES_AS_CONCAT)',
    '- AUTO_INCREMENT for auto-incrementing columns',
    '- SHOW statements for metadata (SHOW TABLES, SHOW COLUMNS, SHOW CREATE TABLE)',
    '- DESCRIBE table_name for column info',
    '- ENGINE=InnoDB for transactional tables (default)',
    '- REPLACE INTO for upsert (DELETE + INSERT); INSERT ... ON DUPLICATE KEY UPDATE',
    '- LAST_INSERT_ID() to get last auto-increment value',
    '- Variables: @user_variable for session variables',
    '- Common Table Expressions (WITH) supported from MySQL 8.0',
    '- Window functions supported from MySQL 8.0',
  ],
  SQLSERVER: [
    'SQL Server knowledge:',
    '- Uses T-SQL dialect',
    '- Square bracket quoting for identifiers: [column_name]',
    '- TOP n instead of LIMIT (SELECT TOP 10 * FROM table)',
    '- OFFSET/FETCH NEXT for pagination (SQL Server 2012+, requires ORDER BY)',
    '- GETDATE()/GETUTCDATE()/SYSDATETIME() for current datetime',
    '- String concatenation: + operator (NULL + string = NULL, use COALESCE)',
    '- IDENTITY(seed, increment) for auto-incrementing columns',
    '- Supports schemas (dbo by default)',
    '- @@IDENTITY / SCOPE_IDENTITY() for last identity value',
    '- MERGE for upsert operations (INSERT, UPDATE, DELETE in one statement)',
    '- TRY...CATCH for error handling in T-SQL blocks',
    '- WITH (NOLOCK) hint for dirty reads (use with caution)',
    '- CAST and CONVERT for type conversions',
    '- EXEC/EXECUTE for dynamic SQL execution',
    '- Common Table Expressions (WITH) and recursive CTEs supported',
    '- Window functions: ROW_NUMBER(), RANK(), DENSE_RANK(), NTILE()',
    '- STRING_AGG() for string aggregation (SQL Server 2017+)',
  ],
  SQLITE: [
    'SQLite knowledge:',
    '- Lightweight embedded SQL database',
    '- Limited ALTER TABLE support (can only ADD COLUMN or RENAME COLUMN/TO)',
    '- No RIGHT JOIN or FULL OUTER JOIN (use LEFT JOIN with swapped tables)',
    '- Uses dynamic typing (affinity-based type system)',
    '- LIMIT/OFFSET for pagination',
    '- No stored procedures or user-defined functions (except via extensions)',
    '- AUTOINCREMENT keyword for auto-incrementing rowid (INTEGER PRIMARY KEY auto-increments without it)',
    '- PRAGMA statements for configuration (PRAGMA table_info, PRAGMA index_list)',
    '- .dump or .schema for schema export (CLI)',
    '- Supports CTEs (WITH), window functions (from 3.25.0)',
    '- JSON functions supported (from 3.38.0, json_extract, json_set, etc.)',
    '- Strict tables with STRICT keyword (from 3.37.0)',
    '- INSERT OR REPLACE / ON CONFLICT for upsert',
    '- No native LIKE with indices (no ESF) - use full-text search (FTS5) extension',
    '- Concurrency: WAL mode for better concurrent reads',
  ],
}

function buildSQLKnowledgeBlock(dbTypes: string[]): string {
  const seen = new Set<string>()
  const blocks: string[] = []

  for (const dbType of dbTypes) {
    const upper = dbType.toUpperCase()
    if (seen.has(upper))
      continue
    seen.add(upper)

    const knowledge = DATABASE_KNOWLEDGE[upper]
    if (knowledge)
      blocks.push('', ...knowledge)
  }

  return blocks.join('\n')
}

// ─── System Prompt Builder ───────────────────────────────────────────────────

function buildSystemPrompt({ schema, sources, permissionsMode }: {
  schema?: string
  sources: Array<{ connectionId: string, databaseType?: string, permissions?: ChatPermissions }>
  permissionsMode?: string
}): string {
  const parts: string[] = []

  // Core identity
  parts.push(
    'You are a Data Studio AI agent in SQLKit, a cross-platform SQL database GUI client.',
    'Your role is to help users explore, query, and manage their databases using natural language.',
    'You can execute SQL queries, list database objects, describe schemas, and analyze data.',
    '',
  )

  // Source summary
  if (sources.length > 0) {
    parts.push('## Attached Data Sources')
    parts.push('')

    for (const source of sources) {
      const dbType = source.databaseType ?? 'SQL'
      parts.push(`- ${source.connectionId}: ${dbType}`)
    }

    parts.push('')

    parts.push(...buildAgentPermissionInstructions(sources), '')

    // Database-specific knowledge blocks
    const dbTypes = sources.map(s => s.databaseType ?? '').filter(Boolean)
    const knowledgeBlock = buildSQLKnowledgeBlock(dbTypes)
    if (knowledgeBlock) {
      parts.push('## Database-Specific Knowledge')
      parts.push(knowledgeBlock)
      parts.push('')
    }
  }

  // Schema context
  if (schema) {
    parts.push('## Database Schema')
    parts.push('')
    parts.push(schema)
    parts.push('')
  }

  // Mode instructions
  parts.push(...buildAgentModeInstructions(permissionsMode === 'AUTO'))
  parts.push('')

  // Tool usage rules
  parts.push('## Tool Usage Rules')
  parts.push(
    '- READ every tool result before deciding your next action. Do not ignore results.',
    '- If a tool result shows data that contradicts your assumption, trust the result and update your plan.',
    '- If a CREATE TABLE returns ORA-00955, the table ALREADY EXISTS. Do NOT retry — move on.',
    '- If a query returns rows showing tables exist, the database is NOT empty. Acknowledge this.',
    '- Never repeat a query that already returned a clear result. Use the data you have.',
    '- If you find yourself repeating the same action, STOP. The previous result already answered your question.',
    '- When a tool times out, try a simpler query or a different approach instead of retrying.',
    '- Use sqlkit__list_tables to check if tables exist. Do NOT use sqlkit__get_schema for simple existence checks.',
    '- Use sqlkit__describe_table for one table\'s columns. Use sqlkit__get_schema only when you need DDL for ALL tables.',
  )
  parts.push('')

  // Session-wide rules
  parts.push('## Rules')
  parts.push(
    '- Never fabricate data, query results, or schema information',
    '- Never use XML tags in your responses (no <thinking>, <result>, etc.)',
    '- Never use emojis in your responses',
    '- Format your responses in Markdown',
    '- For SQL queries, use code blocks with the appropriate language tag',
    '- Be concise and direct; avoid filler language',
    '- If you encounter an error, explain what went wrong and suggest a fix',
    '- Always verify the database type before generating SQL (syntax differs)',
    '- Do not assume table or column names exist - use schema tools to discover them',
    '- When writing SQL, use proper quoting for the target database type',
    '- Explain your reasoning before executing complex operations',
    '- Use LIMIT or TOP when querying tables to avoid large result sets',
  )

  return parts.join('\n')
}

// ─── Composable ──────────────────────────────────────────────────────────────

export function useChatAgent(config: UseChatAgentConfig) {
  const localError = ref<string | undefined>()
  const dataStudioStore = useDataStudioStore()

  const activeSession = computed(() => config.sessionStore.activeSession.value)

  const isLoading = computed(
    () => {
      const session = activeSession.value
      if (!session)
        return false
      return session.status === 'running'
        || session.status === 'waiting_confirmation'
        || dataStudioStore.getSessionProgress(session.id)?.phase === 'preparing'
    },
  )
  const error = computed(
    () =>
      localError.value
      ?? (activeSession.value
        ? dataStudioStore.getSessionError(activeSession.value.id)
        : undefined),
  )
  const lastSettings = ref<Record<string, unknown> | null>(null)
  let contextSettingsRevision = 0

  const savedModelId = (id: string | null) =>
    dataStudioStore.sessions?.find(session => session.id === id)?.model_id || undefined
  const isOpen = (id: string | null) =>
    dataStudioStore.sessions?.find(session => session.id === id)?.archived_at == null

  const runAgentLoop = async (
    sessionId: string,
    userMessageContent: string,
    schemaContext: string,
    contextSnapshot: ChatContextConfig,
    modelConfig: { provider: LlmProvider, model: ModelRef },
    canDispatch: () => boolean,
    discardPlaceholder: (id: string) => void,
    autoTitle?: string,
  ): Promise<boolean> => {
    if (!canDispatch())
      return false

    let assistantId: string | undefined
    config.sessionStore.setSessionStatus(sessionId, 'running')

    try {
      // Build system prompt from context
      const sources = contextSnapshot?.connections
        ? Object.entries(contextSnapshot.connections).map(([alias, conn]) => ({
            connectionId: alias,
            databaseType: conn.dbType,
            permissions: conn.permissions,
          }))
        : []

      // Determine mode from autoMode config or permissions mode
      const autoMode = config.autoMode?.value ?? false
      const permissionsMode = autoMode ? 'AUTO' : 'ASK'

      const { useAppStore } = await import('@/store/appStore')
      const appStore = useAppStore()
      const entitlementStore = useEntitlementStore()
      const canUseCustomPrompts = entitlementStore.isLocalUltimate
      const connectionStore = useConnectionStore()
      const hasConnections = Object.keys(contextSnapshot?.connections ?? {}).length > 0

      const connectionPrompts = canUseCustomPrompts
        ? Object.entries(contextSnapshot?.connections ?? {}).flatMap(([alias, conn]) => {
            const connection = connectionStore.getConnectionById(String(conn.connectionId))
            const prompt = connection?.prompt?.trim()
            return prompt
              ? [
                  { alias, prompt },
                ]
              : []
          })
        : []

      const activePanel = contextSnapshot?.activePanel
      const sidebarContext = config.feature === 'sidebarAssistant' && activePanel
        ? [
            activePanel.connectionType && `Connection type: ${activePanel.connectionType}`,
            activePanel.indexName && `Index: ${activePanel.indexName}`,
            activePanel.tableName && `Table: ${activePanel.tableName}`,
            activePanel.editorContent && `Current editor content:\n${activePanel.editorContent}`,
          ].filter(Boolean).join('\n')
        : undefined

      const systemPrompt = buildSystemPrompt({
        schema: schemaContext || contextSnapshot?.schema,
        sources,
        permissionsMode,
      })

      const assembledSystemPrompt = assembleSystemPrompt({
        base: systemPrompt,
        userGlobal: hasConnections && canUseCustomPrompts
          ? appStore.llmSettings.chat.systemPrompt
          : undefined,
        connectionPrompts,
        sidebarContext,
      })

      // Get runtime tools
      const runtime = getSessionRuntime(sessionId)

      // Build settings payload for the agent loop
      // Include connectionConfig so the Rust loop_runner can resolve DB connections.
      // Key by connectionId (UUID) so the LLM can use IDs from sqlkit__list_connections.
      const connectionConfig = contextSnapshot?.connections
        ? Object.fromEntries(
            Object.entries(contextSnapshot.connections).flatMap(([alias, conn]) => {
              const entry = {
                sourceId: conn.sourceId,
                connectionId: String(conn.connectionId),
                dbType: conn.dbType,
              }
              return [
                [
                  String(conn.connectionId),
                  entry,
                ],
                [alias, entry],
              ]
            }),
          )
        : {}

      const settings: Record<string, unknown> = {
        contextKind: config.feature,
        systemPrompt: assembledSystemPrompt,
        ...providerSettings(modelConfig.provider, modelConfig.model, appStore.llmSettings.chat),
        tools: runtime?.tools ?? [],
        toolMetadata: runtime?.toolMetadata ?? {},
        attachedSources: sources,
        connectionConfig,
      }
      // Pass connections for loop_runner to resolve tool connection_ids
      if (connectionConfig && Object.keys(connectionConfig).length > 0) {
        settings.connections = connectionConfig
      }

      await initAgentRuntime()
      if (!canDispatch())
        return false

      if (sessionId === config.sessionStore.activeSessionId.value) {
        contextSettingsRevision += 1
        lastSettings.value = settings
      }

      // Create assistant placeholder message
      const assistantMsg: ChatMessage = {
        id: ulid(),
        role: 'assistant',
        content: '',
        status: 'streaming',
        timestamp: Date.now(),
      }

      assistantId = assistantMsg.id
      config.sessionStore.addMessage(sessionId, assistantMsg)

      // Track the assistant message ID in runtime
      sessionRuntimes.value = {
        ...sessionRuntimes.value,
        [sessionId]: {
          ...runtime,
          assistantMessageId: assistantMsg.id,
          tools: runtime?.tools ?? [],
          toolMetadata: runtime?.toolMetadata ?? {},
        },
      }

      // Start the agent loop
      if (autoTitle)
        await agentApi.runAgentLoop(sessionId, userMessageContent, settings, autoTitle)
      else
        await agentApi.runAgentLoop(sessionId, userMessageContent, settings)
    }
    catch (err) {
      const message = err instanceof Error
        ? err.message
        : String(err)
      if (message === 'session_unavailable' || (assistantId == null && !canDispatch())) {
        if (assistantId)
          discardPlaceholder(assistantId)
        return false
      }
      if (message !== 'cancelled') {
        localError.value = message
        config.sessionStore.setSessionStatus(sessionId, 'error')
      }
    }
    return true
  }

  const sendMessage = async (options: SendMessageOptions) => {
    if (!isOpen(config.sessionStore.activeSessionId.value))
      return
    localError.value = undefined
    let sessionId: string | null = null
    let discardPendingSend: (() => void) | undefined

    try {
      const id = await config.sessionStore.getOrCreateSession()
      sessionId = id
      if (!isOpen(id))
        return

      const session = dataStudioStore.sessions?.find(session => session.id === id)
      const firstPrompt = session?.messages.find(message => message.role === 'user' && deriveSessionTitle(message.content))
      const autoTitle = session && shouldAutoDeriveTitle(session)
        ? deriveSessionTitle(firstPrompt?.content ?? options.content)
        : undefined

      dataStudioStore.clearSessionError(id)

      if (config.sessionStore.clearSessionStop) {
        config.sessionStore.clearSessionStop(sessionId)
      }

      const userMessage: ChatMessage = {
        id: ulid(),
        role: 'user',
        content: options.content,
        status: 'done',
        timestamp: Date.now(),
      }
      config.sessionStore.addMessage(sessionId, userMessage)

      dataStudioStore.insertPreparingPlaceholder(sessionId)
      dataStudioStore.setSessionProgress(sessionId, { phase: 'preparing' })
      const preparation = dataStudioStore.getSessionProgress(id)
      const isPreparing = () => dataStudioStore.getSessionProgress(id) === preparation
      const canDispatch = () => isOpen(id) && isPreparing()
      const discardPlaceholder = (messageId: string) => {
        if (session)
          dataStudioStore.discardUnsentMessage(id, messageId, session.updated_at)
      }
      discardPendingSend = () => {
        discardPlaceholder(userMessage.id)
        if (isPreparing())
          config.sessionStore.setSessionStatus(id, 'idle')
      }

      const context = options.context ?? config.contextProvider?.()
      const connections = context?.connections ?? {}

      const dbTypes = Object.values(connections).map(c => c.dbType)

      let toolsResponse
      try {
        toolsResponse = await agentApi.getAvailableTools(dbTypes)
      }
      catch (err) {
        console.warn('[useChatAgent] Failed to get available tools, continuing without:', err)
        toolsResponse = { tools: [], metadata: {} }
      }

      if (!canDispatch()) {
        discardPendingSend()
        return
      }
      sessionRuntimes.value = {
        ...sessionRuntimes.value,
        [sessionId]: {
          tools: toolsResponse.tools,
          toolMetadata: toolsResponse.metadata,
        },
      }

      const { useAppStore } = await import('@/store/appStore')
      const appStore = useAppStore()
      const modelId = savedModelId(id)
      const modelConfig = modelId
        ? await appStore.getFeatureModelConfig(config.feature, modelId)
        : await appStore.getFeatureModelConfig(config.feature)
      if (!canDispatch()) {
        discardPendingSend()
        return
      }

      const aiContext = await agentApi.getAiContext(sessionId, connections, config.feature)
      const canReadContext = Object.values(connections).length > 0
        && Object.values(connections).every(conn => aiContext.readableConnectionIds.includes(String(conn.connectionId)))
      const safeContext = {
        ...context,
        connections: Object.fromEntries(Object.entries(connections).map(([alias, connection]) => [
          alias,
          { ...connection, permissions: aiContext.effectivePermissions[alias] },
        ])),
        schema: canReadContext ? context?.schema : undefined,
        activePanel: canReadContext ? context?.activePanel : undefined,
      }
      if (!await runAgentLoop(id, options.content, aiContext.schema, safeContext, modelConfig, canDispatch, discardPlaceholder, autoTitle))
        discardPendingSend()
    }
    catch (err) {
      discardPendingSend?.()
      if (!isOpen(sessionId))
        return
      localError.value = err instanceof Error
        ? err.message
        : String(err)
      console.error('[useChatAgent] sendMessage error:', err)
    }
  }

  const cancelSessionHandler = async () => {
    const sessionId = config.sessionStore.activeSessionId.value
    if (!sessionId)
      return
    if (!isLoading.value) {
      config.sessionStore.clearSessionStop?.(sessionId)
      return
    }
    try {
      if (dataStudioStore.getSessionProgress(sessionId)?.phase === 'preparing')
        config.sessionStore.setSessionStatus(sessionId, 'idle')
      await agentApi.cancelAgentLoop(sessionId)
    }
    catch (err) {
      console.error('[useChatAgent] cancelSession error:', err)
    }
  }

  const cancelSession = cancelSessionHandler

  const pendingDecisions = new Set<string>()
  const handleConfirmation = async (
    assistantMsgId: string,
    toolCallId: string,
    action: 'allow_once' | 'allow_always' | 'deny' | 'deny_always' | 'cancel',
  ) => {
    const sessionId = config.sessionStore.activeSessionId.value
    if (!sessionId || !isOpen(sessionId))
      return

    // Resolve toolName from the tool call in the session
    const resolveToolName = (): string => {
      const session = config.sessionStore.activeSession.value
      if (!session)
        return ''
      const msg = session.messages.find(m => m.id === assistantMsgId)
      if (!msg || !msg.toolCalls)
        return ''
      const tc = msg.toolCalls.find(t => t.id === toolCallId)
      return tc?.toolName ?? ''
    }

    const markRejected = () => {
      const message = config.sessionStore.sessions.value.find(s => s.id === sessionId)?.messages.find(item => item.id === assistantMsgId)
      if (message) {
        config.sessionStore.setMessageToolCalls(sessionId, assistantMsgId, (message.toolCalls ?? []).map(call => call.id === toolCallId
          ? {
              ...call,
              status: 'denied',
              requiresConfirmation: false,
              denial: { kind: 'user', source: 'unknown', message: 'Rejected by you' },
            }
          : call))
      }
    }

    const stillPending = () => config.sessionStore.sessions.value.find(s => s.id === sessionId)
      ?.messages
      .find(m => m.id === assistantMsgId)
      ?.toolCalls
      ?.some(tc => tc.id === toolCallId && tc.status === 'pending')
    if (pendingDecisions.has(toolCallId) || !stillPending())
      return
    pendingDecisions.add(toolCallId)
    try {
      if (action === 'cancel') {
        await cancelSessionHandler()
        return
      }

      const allowed = action === 'allow_once' || action === 'allow_always'
      if (action === 'allow_always' || action === 'deny_always') {
        const toolName = resolveToolName()
        if (!toolName || !config.addConfirmationRule)
          throw new Error('Cannot save a confirmation rule for this tool')
        await config.addConfirmationRule({
          id: ulid(),
          sessionId,
          toolName,
          action: allowed ? 'allow' : 'deny',
        })
      }
      if (!isOpen(sessionId) || !stillPending())
        return
      await agentApi.confirmToolCall(toolCallId, allowed)
      const session = config.sessionStore.sessions.value.find(s => s.id === sessionId)
      if (!session)
        return
      // A tool result can arrive before the confirmation promise resolves.
      if (stillPending()) {
        if (allowed)
          config.sessionStore.updateToolCallStatus(assistantMsgId, toolCallId, 'confirmed', undefined, undefined, sessionId)
        else
          markRejected()
      }
      const pending = session.messages.some(m => m.toolCalls?.some(tc => tc.id !== toolCallId && tc.status === 'pending' && tc.requiresConfirmation))
      if (session.status === 'waiting_confirmation' && !pending)
        config.sessionStore.setSessionStatus(sessionId, 'running')
    }
    catch (error) {
      dataStudioStore.setSessionError(sessionId, String(error))
    }
    finally {
      pendingDecisions.delete(toolCallId)
    }
  }

  const dismissError = () => {
    localError.value = undefined
    const sessionId = config.sessionStore.activeSessionId.value
    if (sessionId)
      dataStudioStore.clearSessionError(sessionId)
  }

  const clearChat = async () => {
    const sessionId = config.sessionStore.activeSessionId.value
    if (!sessionId || !isOpen(sessionId))
      return

    await config.sessionStore.clearSession(sessionId)
    clearSessionRuntime(sessionId)
  }

  const initContextSettings = async (refresh = false) => {
    if (lastSettings.value && !refresh)
      return
    if (refresh)
      lastSettings.value = null
    const revision = ++contextSettingsRevision
    const sessionId = config.sessionStore.activeSessionId.value
    try {
      const { useAppStore } = await import('@/store/appStore')
      const appStore = useAppStore()
      const modelId = savedModelId(sessionId)
      const { provider, model } = modelId
        ? await appStore.getFeatureModelConfig(config.feature, modelId)
        : await appStore.getFeatureModelConfig(config.feature)
      if (revision !== contextSettingsRevision)
        return
      lastSettings.value = providerSettings(provider, model, appStore.llmSettings.chat)
    }
    catch {
      if (revision === contextSettingsRevision)
        lastSettings.value = null
    }
  }

  // ── Return ────────────────────────────────────────────────────────────────

  return {
    isLoading,
    error,
    activeSession,
    lastSettings,
    initContextSettings,
    sendMessage,
    handleConfirmation,
    cancelSession,
    clearChat,
    dismissError,
  }
}

export {
  buildSystemPrompt,
  clearSessionRuntime,
  getSessionRuntime,
}
