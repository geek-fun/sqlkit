import type { ApiError, ApiResponse } from '@/types/api'
import type { ExplainResult } from '@/types/explainPlan'
import { invoke } from '@tauri-apps/api/core'
import { defineStore } from 'pinia'
import { closeWorkspace, focusWorkspace, neighborTab, openWorkspace } from '@/common/workspaceTabs'
import { withMinLoadingTime } from '@/composables/useMinLoadingTime'
import { isApiError, isApiSuccess } from '@/types/api'
import { parseExplainResult } from '@/utils/explainPlanParser'
import { useConnectionStore } from './connectionStore'
import { useHistoryStore } from './historyStore'

export type QueryResult = {
  columns: string[]
  columnTypes: string[]
  rows: Record<string, unknown>[]
  rowsAffected?: number
  executionTimeMs?: number
  truncated?: boolean
  resultSets?: QueryResult[]
}

export type ErDiagramMeta = {
  database: string
  schema?: string
}

export type TableViewSubPage = 'data' | 'schema' | 'indexes' | 'foreign_keys' | 'triggers'

export type TableViewMeta = {
  tableName: string
  database: string
  schema?: string
  subPage?: TableViewSubPage
}

export type ListingTabMeta = {
  type: 'VIEW' | 'PROCEDURE' | 'FUNCTION'
  database: string
  schema?: string
}

export type QueryTab = {
  id: string
  name: string
  content: string
  /** Decrypted workspace tabs must not be serialized by Pinia. */
  syncOwner?: string
  syncSource?: { id: string, operation: string }
  /** Saved connection that owns this tab. */
  connectionId?: string
  database?: string
  schema?: string
  isExecuting: boolean
  hasUnsavedChanges: boolean
  filePath?: string
  results?: QueryResult
  error?: ApiError | string
  executionTime?: number
  /** The exact SQL statement that produced `results`. May differ from `content` (a multi-statement editor buffer). Used to map results back to a table. */
  lastExecutedSql?: string
  tableView?: TableViewMeta
  erDiagram?: ErDiagramMeta
  listingTab?: ListingTabMeta
  /** If set, this tab is orphaned from the specified connection and cannot execute queries */
  orphanFromConnectionId?: string
  outputView?: 'results' | 'explain'
  panelHeight?: number
  /** Parsed explain plan result */
  explainPlan?: ExplainResult
  /** Explain plan error message */
  explainError?: string | null
  /** Whether an explain query is currently running */
  isExplaining?: boolean
}

type TabStoreState = {
  tabs: QueryTab[]
  activeTabId: string | null
  workspaceIds: string[] | null
  recentWorkspaces: string[]
  workspaceTabs: Record<string, string>
}

const generateId = (): string => crypto.randomUUID()

export const useTabStore = defineStore('tabs', {
  state: (): TabStoreState => ({
    tabs: [],
    activeTabId: null,
    workspaceIds: null,
    recentWorkspaces: [],
    workspaceTabs: {},
  }),

  getters: {
    activeWorkspaceId: state => state.recentWorkspaces[0] ?? null,

    tabsForWorkspace: state => (connectionId: string | null): QueryTab[] =>
      state.tabs.filter(tab => (tab.connectionId ?? null) === connectionId),

    activeTab: (state): QueryTab | undefined =>
      state.tabs.find(t => t.id === state.activeTabId),

    tabById: state => (id: string): QueryTab | undefined =>
      state.tabs.find(t => t.id === id),

    tabByFilePath: state => (filePath: string): QueryTab | undefined =>
      state.tabs.find(t => t.filePath === filePath),

    unsavedTabs: (state): QueryTab[] =>
      state.tabs.filter(t => t.hasUnsavedChanges),

    tabCount: (state): number => state.tabs.length,
  },

  actions: {
    restoreWorkspaces(connectionIds: string[]) {
      const known = new Set(connectionIds)
      const workspaceIds = this.workspaceIds ?? [
        ...new Set(this.tabs.flatMap((tab) => {
          const id = tab.connectionId ?? tab.orphanFromConnectionId
          return id && known.has(id)
            ? [id]
            : []
        })),
      ]
      this.tabs = this.tabs.flatMap((tab) => {
        const id = tab.connectionId ?? tab.orphanFromConnectionId
        if (!id || (known.has(id) && !tab.orphanFromConnectionId))
          return [tab]
        if (known.has(id)) {
          return [
            { ...tab, connectionId: id, orphanFromConnectionId: undefined },
          ]
        }
        if (tab.tableView || tab.erDiagram || tab.listingTab || !tab.hasUnsavedChanges)
          return []
        return [
          { ...tab, connectionId: undefined, orphanFromConnectionId: id },
        ]
      })
      const active = this.activeTab
      this.workspaceIds = workspaceIds.filter(id => known.has(id))
      const open = new Set(this.workspaceIds)
      const validTabOwner = new Map(this.tabs.map(tab => [tab.id, tab.connectionId ?? '']))
      this.workspaceTabs = Object.fromEntries(
        Object.entries(this.workspaceTabs).filter(([id, tabId]) =>
          (id === '' || known.has(id)) && validTabOwner.get(tabId) === id,
        ),
      )
      if (active && !this.workspaceTabs[active.connectionId ?? ''])
        this.workspaceTabs = { ...this.workspaceTabs, [active.connectionId ?? '']: active.id }
      const migratedWorkspace = active?.connectionId && open.has(active.connectionId)
        ? active.connectionId
        : this.workspaceIds[0]
      const selected = this.recentWorkspaces.find(id => open.has(id)) ?? migratedWorkspace
      this.recentWorkspaces = this.recentWorkspaces.filter(id => open.has(id))
      this.selectWorkspace(selected ?? null)
    },

    openWorkspace(connectionId: string) {
      openWorkspace(this, connectionId)
      this.restoreWorkspaceTab(connectionId)
    },

    selectWorkspace(connectionId: string | null) {
      focusWorkspace(this, connectionId)
      this.restoreWorkspaceTab(connectionId)
    },

    restoreWorkspaceTab(connectionId: string | null) {
      const tabs = this.tabsForWorkspace(connectionId)
      const previous = this.workspaceTabs[connectionId ?? '']
      this.activeTabId = tabs.find(tab => tab.id === previous)?.id ?? tabs[0]?.id ?? null
    },

    closeWorkspace(connectionId: string) {
      const wasActive = this.activeWorkspaceId === connectionId
      closeWorkspace(this, connectionId)
      delete this.workspaceTabs[connectionId]
      this.tabs = this.tabs.filter(tab => tab.connectionId !== connectionId)
      if (wasActive)
        this.restoreWorkspaceTab(this.activeWorkspaceId)
    },

    unsavedWorkspace(owner: string) {
      return this.tabs.filter(tab => tab.syncOwner === owner && tab.hasUnsavedChanges).map(tab => tab.content)
    },
    detachWorkspace(owner: string) {
      for (const tab of this.tabs.filter(tab => tab.syncOwner === owner))
        this.closeTab(tab.id)
    },
    openSyncedQuery(connectionId: string, content: string, owner: string, database?: string, source?: QueryTab['syncSource']) {
      this.openWorkspace(connectionId)
      this.createTab(connectionId, database, undefined, { content, syncOwner: owner, syncSource: source })
    },
    createTab(connectionId?: string, database?: string, schema?: string, synced?: Pick<QueryTab, 'content' | 'syncOwner' | 'syncSource'>): QueryTab {
      const tab: QueryTab = {
        id: generateId(),
        name: `Query ${this.tabs.length + 1}`,
        content: '',
        ...synced,
        connectionId,
        database,
        schema,
        isExecuting: false,
        hasUnsavedChanges: false,
      }
      this.tabs = [...this.tabs, tab]
      this.setActiveTab(tab.id)
      return tab
    },

    openTableViewTab(
      connectionId: string,
      database: string,
      tableName: string,
      schema?: string,
      subPage: TableViewSubPage = 'data',
    ): QueryTab {
      const existing = this.tabs.find(
        t => t.tableView
          && t.tableView.tableName === tableName
          && t.tableView.database === database
          && (t.tableView.schema ?? null) === (schema ?? null)
          && t.connectionId === connectionId
          && !t.orphanFromConnectionId,
      )
      if (existing) {
        existing.tableView = { ...existing.tableView!, subPage }
        this.setActiveTab(existing.id)
        return existing
      }

      const tab: QueryTab = {
        id: generateId(),
        name: tableName,
        content: '',
        connectionId,
        database,
        schema,
        isExecuting: false,
        hasUnsavedChanges: false,
        tableView: { tableName, database, schema, subPage },
      }
      this.tabs = [...this.tabs, tab]
      this.setActiveTab(tab.id)
      return tab
    },

    openErDiagramTab(connectionId: string, database: string, schema?: string): QueryTab {
      const tab: QueryTab = {
        id: generateId(),
        name: `ER Diagram - ${database}${schema
          ? `.${schema}`
          : ''}`,
        content: '',
        connectionId,
        database,
        schema,
        isExecuting: false,
        hasUnsavedChanges: false,
        erDiagram: { database, schema },
      }
      this.tabs = [...this.tabs, tab]
      this.setActiveTab(tab.id)
      return tab
    },

    openListingTab(connectionId: string, database: string, type: 'VIEW' | 'PROCEDURE' | 'FUNCTION', schema?: string): QueryTab {
      const existing = this.tabs.find(
        t => t.listingTab
          && t.listingTab.type === type
          && t.listingTab.database === database
          && (t.listingTab.schema ?? null) === (schema ?? null)
          && t.connectionId === connectionId
          && !t.orphanFromConnectionId,
      )
      if (existing) {
        this.setActiveTab(existing.id)
        return existing
      }

      const typeLabel = type === 'VIEW'
        ? 'Views'
        : type === 'PROCEDURE'
          ? 'Procedures'
          : 'Functions'
      const tabName = schema
        ? `${typeLabel} — ${schema}`
        : `${typeLabel} — ${database}`
      const tab: QueryTab = {
        id: generateId(),
        name: tabName,
        content: '',
        connectionId,
        database,
        schema,
        isExecuting: false,
        hasUnsavedChanges: false,
        listingTab: { type, database, schema },
      }
      this.tabs = [...this.tabs, tab]
      this.setActiveTab(tab.id)
      return tab
    },

    closeTab(tabId: string) {
      const index = this.tabs.findIndex(t => t.id === tabId)
      if (index === -1)
        return

      const connectionId = this.tabs[index].connectionId ?? null
      const workspaceTabs = this.tabsForWorkspace(connectionId)
      const next = neighborTab(workspaceTabs, tabId)
      this.tabs = [
        ...this.tabs.slice(0, index),
        ...this.tabs.slice(index + 1),
      ]

      if (this.workspaceTabs[connectionId ?? ''] === tabId)
        delete this.workspaceTabs[connectionId ?? '']
      if (this.activeTabId === tabId) {
        if (next)
          this.setActiveTab(next.id)
        else
          this.activeTabId = null
      }
    },

    closeAllTabs() {
      this.tabs = []
      this.activeTabId = null
      this.workspaceTabs = {}
    },

    closeTabsForConnection(connectionId: string) {
      const remaining = this.tabs.filter(t => t.connectionId !== connectionId)
      this.tabs = remaining
      const { [connectionId]: _, ...restWorkspaceTabs } = this.workspaceTabs
      this.workspaceTabs = restWorkspaceTabs
      if (this.activeTabId && !remaining.some(t => t.id === this.activeTabId)) {
        const scoped = this.activeWorkspaceId
          ? this.tabsForWorkspace(this.activeWorkspaceId)
          : remaining
        this.activeTabId = scoped[0]?.id ?? null
      }
    },

    updateTabContent(tabId: string, content: string) {
      const tab = this.tabs.find(t => t.id === tabId)
      if (tab) {
        tab.content = content
        tab.hasUnsavedChanges = true
      }
    },

    updateTabName(tabId: string, name: string) {
      const tab = this.tabs.find(t => t.id === tabId)
      if (tab) {
        tab.name = name
      }
    },

    async executeQuery(tabId: string, sqlToExecute?: string) {
      const tab = this.tabs.find(t => t.id === tabId)
      if (!tab || tab.orphanFromConnectionId || tab.isExecuting) {
        return
      }

      const sql = sqlToExecute !== undefined
        ? sqlToExecute
        : tab.content

      if (typeof sql !== 'string' || sql.trim() === '') {
        return
      }

      tab.lastExecutedSql = sql
      const activeConnectionId = tab.connectionId
      if (!activeConnectionId) {
        return
      }

      tab.outputView = 'results'
      tab.isExecuting = true
      tab.error = undefined
      tab.results = undefined

      const connectionStore = useConnectionStore()
      const connection = connectionStore.getConnectionById(activeConnectionId)
      const historyStore = useHistoryStore()

      const queryStartTime = Date.now()
      let actualExecutionTime = 0

      try {
        let response: ApiResponse<QueryResult>

        await withMinLoadingTime(async () => {
          response = await invoke<ApiResponse<QueryResult>>('execute_query', {
            connectionId: activeConnectionId,
            sql,
            database: tab.database ?? null,
          })
          actualExecutionTime = Date.now() - queryStartTime
        })

        if (isApiSuccess(response!)) {
          tab.results = response!.data
          tab.executionTime = actualExecutionTime
          if (!tab.syncOwner) {
            historyStore.addEntry({
              sql,
              connectionId: activeConnectionId,
              connectionName: connection?.name ?? activeConnectionId,
              database: tab.database,
              timestamp: Date.now(),
              executionTime: actualExecutionTime,
              status: 'success',
            })
          }
        }
        else if (isApiError(response!)) {
          const err = response!.error
          if (tab.database && err.details) {
            const firstBreak = err.details.indexOf('\n')
            if (firstBreak !== -1) {
              err.details = `${err.details.slice(0, firstBreak)} in database: "${tab.database}"${err.details.slice(firstBreak)}`
            }
            else {
              err.details = `${err.details} in database: "${tab.database}"`
            }
          }
          else if (tab.database) {
            err.details = `in database: "${tab.database}"`
          }
          tab.error = err
          if (!tab.syncOwner) {
            historyStore.addEntry({
              sql,
              connectionId: activeConnectionId,
              connectionName: connection?.name ?? activeConnectionId,
              database: tab.database,
              timestamp: Date.now(),
              executionTime: actualExecutionTime,
              status: 'error',
              errorMessage: response!.error.message,
            })
          }
        }
      }
      catch (error) {
        actualExecutionTime = Date.now() - queryStartTime
        tab.error = String(error)
        if (!tab.syncOwner) {
          historyStore.addEntry({
            sql,
            connectionId: activeConnectionId,
            connectionName: connection?.name ?? activeConnectionId,
            database: tab.database,
            timestamp: Date.now(),
            executionTime: actualExecutionTime,
            status: 'error',
            errorMessage: String(error),
          })
        }
      }
      finally {
        tab.isExecuting = false
      }
    },

    async explainQuery(tabId: string, sqlOverride?: string) {
      const tab = this.tabs.find(t => t.id === tabId)
      if (!tab || tab.orphanFromConnectionId)
        return

      const sql = sqlOverride ?? tab.content
      if (!sql.trim())
        return

      const connId = tab.connectionId
      if (!connId)
        return

      tab.outputView = 'explain'
      tab.isExplaining = true
      tab.explainError = undefined
      tab.explainPlan = undefined

      try {
        const result = await invoke<{
          database_type: string
          raw: string
          format: string
          analyze: boolean
        }>('explain_query', {
          connectionId: connId,
          sql,
          analyze: true,
          database: tab.database,
        })

        tab.explainPlan = parseExplainResult(
          result.raw,
          result.database_type,
          result.format as 'json' | 'text',
          result.analyze,
        )
        tab.explainError = undefined
      }
      catch (error) {
        tab.explainPlan = undefined
        tab.explainError = String(error)
      }
      finally {
        tab.isExplaining = false
      }
    },

    clearExplain(tabId: string) {
      const tab = this.tabs.find(t => t.id === tabId)
      if (tab) {
        tab.explainPlan = undefined
        tab.explainError = undefined
        tab.isExplaining = false
      }
    },

    setActiveTab(tabId: string) {
      const tab = this.tabById(tabId)
      if (tab) {
        this.activeTabId = tabId
        this.workspaceTabs[tab.connectionId ?? ''] = tabId
      }
    },

    setTableSubPage(tabId: string, subPage: TableViewSubPage) {
      const tab = this.tabById(tabId)
      if (tab?.tableView)
        tab.tableView.subPage = subPage
    },

    attachQueryTab(tabId: string, connectionId: string, database?: string) {
      const tab = this.tabById(tabId)
      if (!tab)
        return

      const previous = tab.connectionId ?? ''
      if (this.workspaceTabs[previous] === tabId)
        delete this.workspaceTabs[previous]
      tab.connectionId = connectionId
      tab.database = database
      tab.schema = undefined
      tab.orphanFromConnectionId = undefined
      this.clearResults(tabId)
      this.clearExplain(tabId)
      tab.lastExecutedSql = undefined
    },

    markTabSaved(tabId: string, filePath?: string) {
      const tab = this.tabs.find(t => t.id === tabId)
      if (tab) {
        tab.hasUnsavedChanges = false
        if (filePath) {
          tab.filePath = filePath
          const fileName = filePath.split(/[\\/]/).pop() || filePath
          tab.name = fileName
        }
      }
    },

    clearResults(tabId: string) {
      const tab = this.tabs.find(t => t.id === tabId)
      if (tab) {
        tab.results = undefined
        tab.error = undefined
        tab.executionTime = undefined
      }
    },
  },

  persist: {
    pick: [
      'tabs',
      'activeTabId',
      'workspaceIds',
      'recentWorkspaces',
      'workspaceTabs',
    ],
    serializer: {
      serialize: (data: Partial<TabStoreState>) => {
        const excluded = new Set(data.tabs?.filter(tab => tab.syncOwner).map(tab => tab.id))
        return JSON.stringify({
          ...data,
          activeTabId: data.activeTabId && excluded.has(data.activeTabId)
            ? null
            : data.activeTabId,
          workspaceTabs: Object.fromEntries(Object.entries(data.workspaceTabs ?? {}).filter(([,id]) => !excluded.has(id))),
          tabs: data.tabs?.filter(tab => !tab.syncOwner).map(tab => ({
            ...tab,
            isExecuting: false,
            outputView: undefined,
            panelHeight: undefined,
            explainPlan: undefined,
            explainError: undefined,
            isExplaining: false,
          })),
        })
      },
      deserialize: (text: string) => {
        const data = JSON.parse(text) as Partial<TabStoreState>
        return {
          ...data,
          tabs: data.tabs?.map(tab => ({ ...tab, isExecuting: false })),
        }
      },
    },
  },
})
