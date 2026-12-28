<script setup lang="ts">
import type { StatementToExecute } from '@/composables/useSqlStatements'
import type { SavedQueryMetadata } from '@/datasources/fileApi'
import type { TableInfo } from '@/store/databaseStore'
import type { QueryTab, TableViewSubPage } from '@/store/tabStore'
import type { ApiResponse } from '@/types/api'
import { invoke } from '@tauri-apps/api/core'
import { useWindowSize } from '@vueuse/core'
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { isSshTunnelStrippedError, shouldStripSshTunnel } from '@/common'
import { formatEditorSql } from '@/common/formatSql'
import { DataTableView, QueryResultPanel, QueryTabs, TableViewTabs } from '@/components/database-browser'
import ListingTab from '@/components/database-browser/ListingTab.vue'
import ErDiagramView from '@/components/er-diagram/ErDiagramView.vue'
import ConnectionWorkspaceTabs from '@/components/layout/ConnectionWorkspaceTabs.vue'
import { CreateDatabaseDialog, CreateObjectDialog, CreateTableDialog, DatabaseTreeToolbar, DisconnectedWorkspaceCard, DropDatabaseDialog, SavedQueriesPanel, SchemaTree, SidebarSplitView } from '@/components/sidebar'
import SQLEditor from '@/components/SQLEditor.vue'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DestructiveConfirmDialog } from '@/components/ui/destructive-confirm-dialog'
import { ResizeHandle } from '@/components/ui/resize-handle'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { openUpgradeDialog } from '@/components/upgrade'
import { resolveMonacoDialect } from '@/composables/sqlCompletion/dialects'
import { toast } from '@/composables/useNotifications'
import { usePlatform } from '@/composables/usePlatform'
import { useSqlFormatter } from '@/composables/useSqlFormatter'
import { browseApi, loadQueryFile, saveQueryFile, saveQueryFileAs, saveQueryMetadata } from '@/datasources'
import { isMobile, isOhos } from '@/mobile/platform'
import { ConnectionStatus, useAppStore, useConnectionStore, useDatabaseStore, useTabStore } from '@/store'
import { DatabaseType } from '@/store/connectionStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { isApiSuccess } from '@/types/api'
import { isCqlDatabase } from '@/types/connection'

defineOptions({ name: 'QueriesPage' })

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const connectionStore = useConnectionStore()
const databaseStore = useDatabaseStore()
const tabStore = useTabStore()
const entitlementStore = useEntitlementStore()
const { modifierKey } = usePlatform()

const resultPanels = ref<Record<string, boolean>>({})
const workspaceTreeEpochs = ref<Record<string, number>>({})
const workspaceTreeKey = (id: string) => `${id}:${workspaceTreeEpochs.value[id] ?? 0}`
const isPageActive = ref(true)
const DEFAULT_SIDEBAR_WIDTH = 250
const sidebarWidth = ref(DEFAULT_SIDEBAR_WIDTH)
const { width: viewportWidth } = useWindowSize()
const compactTree = computed(() => isMobile && viewportWidth.value < 768)
const showTree = ref(false)
const workspaceTabsRef = ref<InstanceType<typeof ConnectionWorkspaceTabs>>()
const workspacePanel = ref<HTMLElement>()
const tabStageRef = ref<HTMLElement>()
const workspaceToClose = ref<string | null>(null)

let workspaceFade: Animation | null = null
let tabStageFade: Animation | null = null

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const pulseSurfaceFade = (el: HTMLElement | undefined, prev: Animation | null, fromOpacity: number, duration: number) => {
  prev?.cancel()
  if (!el || prefersReducedMotion() || typeof el.animate !== 'function')
    return null
  return el.animate(
    [
      { opacity: fromOpacity },
      { opacity: 1 },
    ],
    { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  )
}
const savingWorkspace = ref(false)
const queryTabsRef = ref<InstanceType<typeof QueryTabs>>()
const schemaTreeRef = ref<InstanceType<typeof SchemaTree>>()
const savedQueriesRef = ref<InstanceType<typeof SavedQueriesPanel>>()
const savedQueriesCollapsed = ref(true)

const { resolveDialect } = useSqlFormatter()

// ── Destructive action dialog state ──
const destructiveDialogOpen = ref(false)
const destructiveActionError = ref('')
const destructiveAction = ref<{ type: 'drop' | 'truncate', table: TableInfo, connectionId: string, database: string, schema?: string } | null>(null)
const isDestructiveActionExecuting = ref(false)
const destructiveTarget = computed(() => {
  const action = destructiveAction.value
  if (!action)
    return ''
  const connection = connectionStore.getConnectionById(action.connectionId)
  return [
    connection?.name ?? action.connectionId,
    action.database,
    action.schema,
    action.table.name,
  ]
    .filter(Boolean)
    .join(' / ')
})
// ── Database action dialog state ──
const createDatabaseDialogOpen = ref(false)
const createSchemaDialogOpen = ref(false)
const dropDatabaseDialogOpen = ref(false)
const createTableDialogOpen = ref(false)
const isDatabaseActionExecuting = ref(false)

const workspaceId = computed(() => tabStore.activeWorkspaceId)
const getConnectionId = () => workspaceId.value
const activeConnection = computed(() => workspaceId.value
  ? connectionStore.getConnectionById(workspaceId.value)
  : undefined)
const workspaceStatus = computed(() => workspaceId.value
  ? connectionStore.getConnectionStatus(workspaceId.value)
  : ConnectionStatus.DISCONNECTED)
const workspaceConnected = computed(() => workspaceStatus.value === ConnectionStatus.CONNECTED)
const workspaceConnecting = computed(() => workspaceStatus.value === ConnectionStatus.CONNECTING)
const workspaceConnectionFailed = computed(() => workspaceStatus.value === ConnectionStatus.ERROR)
const workspaceStatusLabel = computed(() => {
  if (workspaceConnecting.value)
    return t('pages.queries.status.reconnecting')
  return t(workspaceConnectionFailed.value ? 'common.status.failed' : 'common.status.disconnected')
})
const tree = computed(() => workspaceId.value ? databaseStore.workspaceTrees[workspaceId.value] : undefined)
const selectedDatabase = computed(() => tree.value?.database ?? '')
const selectedSchema = computed(() => tree.value?.schema ?? '')
const toggleTreeSearch = () => {
  if (tree.value)
    tree.value.searchOpen = !tree.value.searchOpen
}
const workspaceTabs = computed(() => tabStore.tabsForWorkspace(workspaceId.value))
const queryEditor = ref<InstanceType<typeof SQLEditor> | null>(null)
const activeTab = computed(() => workspaceTabs.value.find(tab => tab.id === tabStore.activeTabId))
watch([
  workspaceId,
  () => activeTab.value?.id,
], () => { showTree.value = false })
const showResultPanel = computed({
  get: () => {
    const tab = activeTab.value
    return tab
      ? resultPanels.value[tab.id] ?? Boolean(tab.results || tab.error || tab.isExecuting || tab.explainPlan || tab.isExplaining || tab.explainError)
      : false
  },
  set: (open: boolean) => {
    if (activeTab.value)
      resultPanels.value[activeTab.value.id] = open
  },
})

const isCqlEditor = computed(() => {
  const connId = activeTab.value?.connectionId
  return isCqlDatabase(connId
    ? connectionStore.getConnectionById(connId)?.type
    : activeConnection.value?.type)
})

const activeDatabase = computed(() => activeTab.value?.database
  || (workspaceId.value
    ? connectionStore.getCurrentDatabase(workspaceId.value)
    : '')
  || undefined)
const activeSchema = computed(() => activeTab.value?.schema)

const editorContent = computed({
  get: () => activeTab.value?.content || '',
  set: (value: string) => {
    if (activeTab.value) {
      tabStore.updateTabContent(activeTab.value.id, value)
    }
  },
})

const connectionIds = computed(() => connectionStore.connections.flatMap(connection => connection.id
  ? [connection.id]
  : []))

watch([
  connectionIds,
  () => connectionStore.hasLoadedConnections,
], ([ids, loaded]) => {
  if (loaded) {
    tabStore.restoreWorkspaces(ids)
    databaseStore.pruneWorkspaceTrees(ids)
  }
}, { immediate: true })

watch([
  () => route.query.connectionId,
  () => connectionStore.hasLoadedConnections,
], ([id, loaded]) => {
  if (route.name === 'queries' && loaded && typeof id === 'string' && connectionStore.getConnectionById(id))
    tabStore.openWorkspace(id)
}, { immediate: true })

onMounted(() => {
  if (!connectionStore.hasLoadedConnections)
    void connectionStore.fetchConnections()
})

watch(workspaceId, (id, prevId) => {
  connectionStore.setActiveConnection(id)
  createDatabaseDialogOpen.value = false
  createSchemaDialogOpen.value = false
  createTableDialogOpen.value = false
  dropDatabaseDialogOpen.value = false
  if (id && prevId && id !== prevId)
    workspaceFade = pulseSurfaceFade(workspacePanel.value, workspaceFade, 0.88, 140)
}, { immediate: true, flush: 'sync' })

watch(
  () => [workspaceId.value, activeTab.value?.id] as const,
  ([wsId, tabId], [prevWsId, prevTabId]) => {
    if (wsId && wsId === prevWsId && tabId && prevTabId && tabId !== prevTabId)
      tabStageFade = pulseSurfaceFade(tabStageRef.value, tabStageFade, 0.9, 120)
  },
)

onUnmounted(() => {
  workspaceFade?.cancel()
  tabStageFade?.cancel()
})

const syncWorkspaceRoute = () => {
  const id = workspaceId.value
  if ((route.query.connectionId ?? null) !== id) {
    void router.replace({
      name: 'queries',
      query: id
        ? { connectionId: id }
        : {},
    })
  }
}

const focusWorkspace = (id: string) => {
  tabStore.openWorkspace(id)
  syncWorkspaceRoute()
}

const reconnectWorkspace = async () => {
  const id = workspaceId.value
  if (!id || workspaceConnecting.value)
    return

  const connection = connectionStore.getConnectionById(id)
  if (shouldStripSshTunnel(connection?.sshTunnel?.enabled, entitlementStore.isLocalUltimate))
    toast.warning(t('components.connectingModal.sshTunnelSkipped'))
  try {
    await connectionStore.connect(id, { activate: false })
  }
  catch (error) {
    if (isSshTunnelStrippedError(error))
      toast.warning(t('components.connectingModal.sshTunnelStripped'))
    toast.error(t('pages.queries.workspace.connectFailed', { name: connection?.name ?? id }), {
      description: String(error),
    })
  }
}

const closeWorkspace = async (id: string) => {
  tabStore.tabsForWorkspace(id).forEach(tab => delete resultPanels.value[tab.id])
  tabStore.closeWorkspace(id)
  delete databaseStore.workspaceTrees[id]
  workspaceTreeEpochs.value = {
    ...workspaceTreeEpochs.value,
    [id]: (workspaceTreeEpochs.value[id] ?? 0) + 1,
  }
  workspaceToClose.value = null
  syncWorkspaceRoute()
  await nextTick()
  if (workspaceId.value)
    workspaceTabsRef.value?.focusActive()
  else
    workspacePanel.value?.focus()
}

const requestWorkspaceClose = (id: string) => {
  const tabs = tabStore.tabsForWorkspace(id)
  if (tabs.some(tab => tab.isExecuting || tab.isExplaining)) {
    toast.info(t('pages.queries.workspace.running'))
    return
  }
  if (tabs.some(tab => tab.hasUnsavedChanges))
    workspaceToClose.value = id
  else
    void closeWorkspace(id)
}

const saveAndCloseWorkspace = async () => {
  const id = workspaceToClose.value
  if (!id || savingWorkspace.value)
    return

  savingWorkspace.value = true
  try {
    const unsaved = tabStore.tabsForWorkspace(id).filter(tab => tab.hasUnsavedChanges)
    for (const tab of unsaved) {
      if (!await saveTab(tab))
        return
    }
    await closeWorkspace(id)
  }
  finally {
    savingWorkspace.value = false
  }
}

const updateTableSubPage = (tabId: string, subPage: TableViewSubPage) => {
  tabStore.setTableSubPage(tabId, subPage)
}

const isTableViewConnectionValid = computed(() => {
  if (!activeTab.value?.tableView)
    return true
  if (activeTab.value.orphanFromConnectionId)
    return false

  const connId = activeTab.value.connectionId
  if (!connId)
    return false

  const status = connectionStore.getConnectionStatus(connId)
  if (status !== ConnectionStatus.CONNECTED)
    return false

  return true
})

const isErDiagramConnectionValid = computed(() => {
  if (!activeTab.value?.erDiagram)
    return true
  if (activeTab.value.orphanFromConnectionId)
    return false
  const connId = activeTab.value.connectionId
  if (!connId)
    return false
  return connectionStore.getConnectionStatus(connId) === ConnectionStatus.CONNECTED
})

type ActiveViewKind = 'table' | 'table-offline' | 'er' | 'er-offline' | 'listing' | 'listing-offline' | 'editor'

const activeViewKind = computed<ActiveViewKind>(() => {
  const tab = activeTab.value
  if (!tab)
    return 'editor'
  if (tab.tableView) {
    return !tab.orphanFromConnectionId && isTableViewConnectionValid.value
      ? 'table'
      : 'table-offline'
  }
  if (tab.erDiagram) {
    return !tab.orphanFromConnectionId && isErDiagramConnectionValid.value
      ? 'er'
      : 'er-offline'
  }
  if (tab.listingTab) {
    return !tab.orphanFromConnectionId && workspaceConnected.value
      ? 'listing'
      : 'listing-offline'
  }
  return 'editor'
})

function isConnectionActive(connId: string | null | undefined): boolean {
  return connId !== null && connId !== undefined && connectionStore.getConnectionStatus(connId) === ConnectionStatus.CONNECTED
}

function getActiveConnectionId(): string | null {
  const connId = getConnectionId()
  return isConnectionActive(connId)
    ? connId
    : null
}

const listingTabObjects = computed(() => {
  const tab = activeTab.value
  const connId = getConnectionId()
  if (!tab?.listingTab || !connId) {
    return null
  }
  const meta = databaseStore.metadata[connId]
  if (!meta) {
    return null
  }
  const objectKey = tab.listingTab.schema
    ? `${tab.listingTab.database}.${tab.listingTab.schema}`
    : tab.listingTab.database
  const schemaObjects = meta.objects[objectKey]
  if (!schemaObjects) {
    return null
  }
  switch (tab.listingTab.type) {
    case 'VIEW': return schemaObjects.views
    case 'PROCEDURE': return schemaObjects.procedures
    case 'FUNCTION': return schemaObjects.functions
    default: return null
  }
})

function handleToolbarExecute() {
  if (isMobile && queryEditor.value?.executeSelection())
    return
  void executeQuery()
}

async function executeQuery(details?: StatementToExecute) {
  if (!activeTab.value) {
    return
  }

  const tabContent = activeTab.value.content || ''
  if (!tabContent.trim()) {
    return
  }

  const sqlToExecute = details?.found ? details.sql : tabContent

  if (!sqlToExecute?.trim()) {
    return
  }

  const connId = getActiveConnectionId()
  if (!connId) {
    toast.warning(t('pages.queries.notifications.selectConnectionFirst'))
    return
  }

  showResultPanel.value = true
  await tabStore.executeQuery(activeTab.value.id, sqlToExecute)
}

async function handleExplainQuery() {
  if (!activeTab.value || activeTab.value.orphanFromConnectionId)
    return
  if (!activeTab.value.content.trim())
    return
  const connId = getActiveConnectionId()
  if (!connId) {
    toast.warning(t('pages.queries.notifications.selectConnectionFirst'))
    return
  }
  showResultPanel.value = true
  await tabStore.explainQuery(activeTab.value.id)
}

async function handleExplainStatement(details: StatementToExecute) {
  if (!activeTab.value || activeTab.value.orphanFromConnectionId)
    return
  const sql = details.found ? details.sql : activeTab.value.content
  if (!sql.trim())
    return
  const connId = getActiveConnectionId()
  if (!connId) {
    toast.warning(t('pages.queries.notifications.selectConnectionFirst'))
    return
  }
  showResultPanel.value = true
  await tabStore.explainQuery(activeTab.value.id, sql)
}

function getActiveDialect(): string | null {
  const connId = getConnectionId()
  if (!connId)
    return null
  const conn = connectionStore.getConnectionById(connId)
  if (!conn)
    return null
  const dbType = conn.type as DatabaseType
  return resolveDialect(dbType)
}

const activeMonacoDialect = computed(() => {
  const formatterId = getActiveDialect()
  return formatterId
    ? resolveMonacoDialect(formatterId)
    : 'sql'
})

const completionContext = computed(() => {
  const connId = activeTab.value?.connectionId || getConnectionId() || undefined
  const db = activeDatabase.value ?? null
  const schema = activeSchema.value ?? null
  // Track async-loaded schema metadata so the provider snapshot rebuilds once
  // databases/schemas/tables arrive (they load after connect, not at mount).
  if (connId) {
    const meta = databaseStore.metadata[connId]
    if (meta) {
      const databases = meta.databases
      if (activeMonacoDialect.value === 'mysql' || activeMonacoDialect.value === 'sql') {
        for (const { name } of databases)
          void meta.tables[name]
      }
      if (db) {
        const schemas = meta.schemas[db] ?? []
        void schemas
        void meta.tables[db]
        for (const s of schemas)
          void meta.tables[`${db}.${s}`]
        if (schema)
          void meta.tables[`${db}.${schema}`]
      }
    }
  }
  return {
    connectionId: connId,
    database: db,
    schema,
    dialectId: activeMonacoDialect.value,
  }
})

function handleFormatSql(sql?: string): string {
  const content = sql ?? activeTab.value?.content ?? ''
  if (!content.trim())
    return content

  const dialect = getActiveDialect() || 'sql'
  const result = formatEditorSql(content, dialect, appStore.editorConfig)

  if (result.error) {
    toast.error(t('pages.queries.notifications.formatFailed'), {
      description: result.error,
    })
  }

  return result.sql
}

function handleToolbarFormat() {
  if (activeTab.value?.orphanFromConnectionId || !activeTab.value)
    return
  if (activeTab.value.content.trim()) {
    const formatted = handleFormatSql()
    if (formatted !== activeTab.value.content) {
      tabStore.updateTabContent(activeTab.value.id, formatted)
    }
  }
}

function handleNewTab() {
  const connId = getConnectionId()
  if (!connId) {
    toast.warning(t('pages.queries.notifications.selectConnectionFirst'))
    return
  }
  const database = tree.value?.databaseFilter || connectionStore.getCurrentDatabase(connId)
  tabStore.createTab(connId, database || undefined)
}

function handleOpenQueryTab(database: string, schema?: string) {
  const connId = getActiveConnectionId()
  if (connId)
    tabStore.createTab(connId, database, schema)
}

function handleTabClose(tabId: string) {
  tabStore.closeTab(tabId)
}

function handleTabCloseForce(tabId: string) {
  tabStore.closeTab(tabId)
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'w') {
    const tab = activeTab.value
    if (tab) {
      e.preventDefault()
      e.stopPropagation()
      queryTabsRef.value?.triggerClose(tab.id)
    }
  }
  if (e.key === 'F6') {
    // Skip form inputs, but keep Monaco's hidden inputarea allowed — it is a
    // <textarea class="inputarea">, and F6 must work while the editor is focused.
    const target = e.target as HTMLElement
    const isMonacoInputArea = !!target.classList?.contains('inputarea')
    const isInput = !isMonacoInputArea
      && (target.tagName === 'INPUT'
        || target.tagName === 'TEXTAREA'
        || target.isContentEditable)
    if (!isInput) {
      e.preventDefault()
      handleExplainQuery()
    }
  }
}

let globalKeydownBound = false
const bindGlobalKeydown = () => {
  if (!globalKeydownBound) {
    window.addEventListener('keydown', handleGlobalKeydown)
    globalKeydownBound = true
  }
}
const unbindGlobalKeydown = () => {
  if (globalKeydownBound) {
    window.removeEventListener('keydown', handleGlobalKeydown)
    globalKeydownBound = false
  }
}

onMounted(bindGlobalKeydown)
onActivated(() => {
  isPageActive.value = true
  bindGlobalKeydown()
  connectionStore.setActiveConnection(workspaceId.value)
})
onDeactivated(() => {
  isPageActive.value = false
  unbindGlobalKeydown()
})
onUnmounted(() => {
  unbindGlobalKeydown()
})

function handleCreateScript(table: TableInfo, database: string, schema?: string) {
  const schemaPrefix = schema
    ? `"${schema}".`
    : ''
  const script = `-- CREATE TABLE script for ${table.name}
-- TODO: Generate actual CREATE TABLE from server
CREATE TABLE ${schemaPrefix}"${table.name}" (
  -- columns will be generated here
);`

  const connId = getActiveConnectionId()
  if (connId) {
    const tab = tabStore.createTab(connId, database, schema)
    tabStore.updateTabContent(tab.id, script)
    tabStore.updateTabName(tab.id, `CREATE_${table.name}.sql`)
  }
}

// Databases speaking the MySQL dialect quote identifiers with backticks.
const MYSQL_LIKE_DB_TYPES = new Set<DatabaseType>([
  DatabaseType.MYSQL,
  DatabaseType.MARIADB,
  DatabaseType.TIDB,
  DatabaseType.OCEANBASE,
  DatabaseType.TDSQL,
  DatabaseType.POLARDB,
  DatabaseType.DORIS,
  DatabaseType.SELECTDB,
  DatabaseType.STARROCKS,
  DatabaseType.DATABEND,
  DatabaseType.GOLDENDB,
  DatabaseType.MANTICORESEARCH,
  DatabaseType.SINGLESTOREMEMSQL,
  DatabaseType.CLOUDSQLMYSQL,
])

function quoteIdentifier(name: string, dbType: DatabaseType | undefined): string {
  if (dbType === DatabaseType.SQLSERVER)
    return `[${name.replace(/\]/g, ']]')}]`
  if (dbType && MYSQL_LIKE_DB_TYPES.has(dbType))
    return `\`${name.replace(/`/g, '``')}\``
  return `"${name.replace(/"/g, '""')}"`
}

function buildSelectTopN(table: TableInfo, schema: string | undefined, n: number, dbType: DatabaseType | undefined): string {
  const tableRef = schema
    ? `${quoteIdentifier(schema, dbType)}.${quoteIdentifier(table.name, dbType)}`
    : quoteIdentifier(table.name, dbType)
  if (dbType === DatabaseType.SQLSERVER)
    return `SELECT TOP ${n} * FROM ${tableRef};`
  if (dbType === DatabaseType.ORACLE || dbType === DatabaseType.OCEANBASE_ORACLE)
    return `SELECT * FROM ${tableRef} FETCH FIRST ${n} ROWS ONLY;`
  return `SELECT * FROM ${tableRef} LIMIT ${n};`
}

function handleSelectTopN(table: TableInfo, database: string, schema?: string, n = 100) {
  const connId = getActiveConnectionId()
  const dbType = connId
    ? connectionStore.getConnectionById(connId)?.type
    : undefined
  const query = buildSelectTopN(table, schema, n, dbType)

  if (connId) {
    const tab = tabStore.createTab(connId, database, schema)
    tabStore.updateTabContent(tab.id, query)
    tabStore.updateTabName(tab.id, `SELECT_${table.name}`)

    tabStore.executeQuery(tab.id)
    showResultPanel.value = true
  }
}

function handleViewStructure(table: TableInfo, database: string, schema?: string) {
  const connId = getActiveConnectionId()
  if (!connId)
    return
  tabStore.openTableViewTab(connId, database, table.name, schema, 'schema')
}

function handleExportData(_table: TableInfo, _database: string, _schema?: string) {
  // TODO: Implement export data functionality
}

function handleShowErDiagram(database: string, schema?: string) {
  if (!entitlementStore.isLocalUltimate) {
    openUpgradeDialog('er_diagram')
    return
  }
  const connId = getActiveConnectionId()
  if (connId)
    tabStore.openErDiagramTab(connId, database, schema)
}

function handleOpenTableFromErDiagram(tableName: string) {
  const connId = getActiveConnectionId()
  const tab = activeTab.value
  if (!connId || !tab?.erDiagram)
    return
  tabStore.openTableViewTab(connId, tab.erDiagram.database, tableName, tab.erDiagram.schema)
}

function handleDropTable(table: TableInfo, database: string, schema?: string) {
  const connectionId = getActiveConnectionId()
  if (!connectionId)
    return
  destructiveActionError.value = ''
  destructiveAction.value = {
    type: 'drop',
    table,
    connectionId,
    database,
    schema,
  }
  destructiveDialogOpen.value = true
}

function handleTruncateTable(table: TableInfo, database: string, schema?: string) {
  const connectionId = getActiveConnectionId()
  if (!connectionId)
    return
  destructiveActionError.value = ''
  destructiveAction.value = {
    type: 'truncate',
    table,
    connectionId,
    database,
    schema,
  }
  destructiveDialogOpen.value = true
}

const restoreTableActionFocus = (event: Event) => {
  const action = destructiveAction.value
  if (action?.connectionId === workspaceId.value) {
    event.preventDefault()
    schemaTreeRef.value?.focusTableActions(action.table, action.database, action.schema)
  }
}

async function handleDestructiveConfirm() {
  const action = destructiveAction.value
  if (!action || isDestructiveActionExecuting.value)
    return

  destructiveActionError.value = ''
  const connId = action.connectionId
  if (!isConnectionActive(connId)) {
    destructiveActionError.value = t('pages.queries.notifications.noActiveConnection')
    return
  }

  const dbType = connectionStore.getConnectionById(connId)?.type
  const cql = isCqlDatabase(dbType)
  const schema = action.schema || (cql ? action.database : undefined)
  if (cql && !schema) {
    destructiveActionError.value = t('pages.queries.selectDatabase')
    return
  }
  const qualifiedName = [schema, action.table.name]
    .filter((name): name is string => !!name)
    .map(name => quoteIdentifier(name, dbType))
    .join('.')
  const sql = action.type === 'drop'
    ? `DROP TABLE IF EXISTS ${qualifiedName};`
    : `TRUNCATE TABLE ${qualifiedName};`

  isDestructiveActionExecuting.value = true
  try {
    const response = await invoke<ApiResponse<unknown>>('execute_query', {
      connectionId: connId,
      sql,
      database: cql ? undefined : action.database,
    })
    if (!isApiSuccess(response))
      throw new Error(response.error.message)
    const actionLabel = action.type === 'drop'
      ? 'dropped'
      : 'truncated'
    toast.success(t('pages.queries.notifications.tableActionSuccess', { action: actionLabel, table: action.table.name }))
    if (connId === workspaceId.value) {
      await schemaTreeRef.value?.refresh().catch((error: unknown) => {
        toast.error(t('transfer.connection.databasesFailed'), {
          description: String(error),
        })
      })
    }
    destructiveDialogOpen.value = false
  }
  catch (err) {
    destructiveActionError.value = t('pages.queries.notifications.tableActionFailed', {
      action: action.type,
      error: err instanceof Error
        ? err.message
        : String(err),
    })
  }
  finally {
    isDestructiveActionExecuting.value = false
  }
}

function handleSelectTable(table: TableInfo, database: string, schema?: string) {
  showTree.value = false
  const connId = getActiveConnectionId()
  if (!connId)
    return
  tabStore.openTableViewTab(connId, database, table.name, schema)
}

async function handleOpenDdlTab(name: string, type: string, database: string, schema?: string) {
  const connId = getActiveConnectionId()
  if (!connId)
    return

  if (type === 'VIEW') {
    showTree.value = false
    tabStore.openTableViewTab(connId, database, name, schema)
    return
  }

  // For PROCEDURE / FUNCTION: fetch DDL and open in a query tab
  const tab = tabStore.createTab(connId, database, schema)
  const objectType = type === 'PROCEDURE'
    ? 'PROCEDURE'
    : 'FUNCTION'
  tabStore.updateTabName(tab.id, `${name}.sql`)
  try {
    const ddl = await browseApi.getObjectDdl(connId, database, schema ?? null, name, objectType)
    const header = `-- ${objectType}: ${schema
      ? `${schema}.`
      : ''}${name}\n\n`
    tabStore.updateTabContent(tab.id, header + ddl)
  }
  catch (err) {
    tabStore.updateTabContent(tab.id, `-- Failed to load DDL for ${name}:\n-- ${String(err)}`)
  }
}

function handleOpenFromListing(info: { name: string, type: string, schema?: string }, database: string) {
  handleOpenDdlTab(info.name, info.type, database, info.schema)
}

async function handleRefreshListingTab() {
  const tab = activeTab.value
  const connId = getConnectionId()
  if (!tab?.listingTab || !connId) {
    return
  }
  try {
    const schema = tab.listingTab.schema || ''
    if (!schema) {
      return
    }
    await databaseStore.fetchSchemaObjects(connId, tab.listingTab.database, schema)
  }
  catch {
    // ignore
  }
}

const openingQueries = new Set<string>()

async function handleOpenSavedQuery(filePath: string, metadata: SavedQueryMetadata | null) {
  const attachedId = metadata?.connectionId
  if (attachedId && !connectionStore.getConnectionById(attachedId)) {
    toast.info(t('pages.queries.workspace.connectionMissing', { name: metadata?.connectionName ?? attachedId }))
    return
  }
  const connectionId = attachedId ?? getConnectionId()
  const existingTab = tabStore.tabByFilePath(filePath)
  if (existingTab) {
    const destination = attachedId || existingTab.connectionId || connectionId
    if (destination && (existingTab.connectionId !== destination || existingTab.orphanFromConnectionId)) {
      if (existingTab.isExecuting || existingTab.isExplaining) {
        toast.info(t('pages.queries.workspace.tabRunning'))
        return
      }
      tabStore.attachQueryTab(existingTab.id, destination, connectionStore.getCurrentDatabase(destination) || undefined)
    }
    if (destination)
      focusWorkspace(destination)
    showTree.value = false
    tabStore.setActiveTab(existingTab.id)
    return
  }
  if (openingQueries.has(filePath))
    return

  openingQueries.add(filePath)
  try {
    const result = await loadQueryFile(filePath)
    if (!result.success) {
      toast.error(t('pages.queries.notifications.loadFailed'), { description: result.message })
      return
    }
    if (connectionId)
      focusWorkspace(connectionId)
    const database = connectionId
      ? connectionStore.getCurrentDatabase(connectionId)
      : ''
    const tab = tabStore.createTab(connectionId ?? undefined, database || undefined)
    tabStore.updateTabContent(tab.id, result.content ?? '')
    tabStore.markTabSaved(tab.id, filePath)
  }
  catch (error) {
    toast.error(t('pages.queries.notifications.loadFailed'), {
      description: error instanceof Error
        ? error.message
        : String(error),
    })
  }
  finally {
    openingQueries.delete(filePath)
  }
}

function sanitizeFileName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30) || 'query'
}

async function saveMetadataEntry(filePath: string, connId: string | undefined) {
  const now = Math.floor(Date.now() / 1000)
  const conn = connId
    ? connectionStore.getConnectionById(connId)
    : undefined
  try {
    await saveQueryMetadata(filePath, {
      connectionId: connId ?? null,
      connectionName: conn?.name ?? null,
      createdAt: now,
      modifiedAt: now,
    })
  }
  catch (error) {
    console.error('Failed to save metadata:', error)
  }
}

async function saveTab(tab: QueryTab, download = false) {
  const connectionName = (tab.connectionId && connectionStore.getConnectionById(tab.connectionId)?.name) || 'query'
  const filename = `${sanitizeFileName(connectionName)}-${sanitizeFileName(tab.name || 'query')}.sql`
  const content = tab.content
  try {
    const result = download
      ? await saveQueryFileAs(content, filename)
      : await saveQueryFile(content, tab.filePath, tab.filePath
          ? undefined
          : filename.replace(/\.sql$/, `-${tab.id.slice(0, 8)}.sql`))
    if (!result)
      return false
    if (!result.success || !result.file_path) {
      toast.error(t('pages.queries.notifications.saveFailed'), { description: result.message })
      return false
    }
    const current = tabStore.tabById(tab.id)
    if (current) {
      tabStore.markTabSaved(tab.id, result.file_path)
      current.hasUnsavedChanges = current.content !== content
    }
    const metadataConnectionId = tab.connectionId
      ?? (tab.orphanFromConnectionId && connectionStore.getConnectionById(tab.orphanFromConnectionId)
        ? tab.orphanFromConnectionId
        : undefined)
    await saveMetadataEntry(result.file_path, metadataConnectionId)
    toast.success(t('pages.queries.notifications.querySaved'), { description: result.file_path })
    void savedQueriesRef.value?.refresh()
    return current
      ? !current.hasUnsavedChanges
      : true
  }
  catch (error) {
    toast.error(t('pages.queries.notifications.saveFailed'), {
      description: error instanceof Error
        ? error.message
        : String(error),
    })
    return false
  }
}

function handleSaveQuery() {
  if (activeTab.value?.content.trim())
    void saveTab(activeTab.value)
}

function handleDownloadQuery() {
  if (activeTab.value?.content.trim())
    void saveTab(activeTab.value, true)
}

function handleDatabaseRefresh() {
  schemaTreeRef.value?.refresh()
}

function handleDatabaseAction(kind: string) {
  switch (kind) {
    case 'createScript':
      if (selectedDatabase.value)
        handleOpenQueryTab(selectedDatabase.value, selectedSchema.value || undefined)
      break
    case 'newDatabase':
      createDatabaseDialogOpen.value = true
      break
    case 'newSchema':
      createSchemaDialogOpen.value = true
      break
    case 'dropDatabase':
      dropDatabaseDialogOpen.value = true
      break
    case 'newTable':
      createTableDialogOpen.value = true
      break
    case 'newView':
    case 'newFunction':
    case 'newProcedure':
      openTemplateTab(kind)
      break
    case 'backupDatabase':
    case 'exportDatabase':
      router.push('/transfer')
      break
    case 'showErDiagram': {
      if (!entitlementStore.isLocalUltimate) {
        openUpgradeDialog('er_diagram')
        break
      }
      const connId = getActiveConnectionId()
      const db = selectedDatabase.value
      // Database-level ER diagram: omit schema to show all tables across all schemas
      if (connId && db) {
        tabStore.openErDiagramTab(connId, db, undefined)
      }
      break
    }
    default:
      toast.info(t('sidebar.notImplemented'))
  }
}

// ── Database CRUD handlers ──

async function handleCreateDatabase(name: string, options: { charset?: string, collation?: string, encoding?: string, locale?: string }) {
  const connId = getActiveConnectionId()
  if (!connId)
    return
  isDatabaseActionExecuting.value = true
  try {
    const dbType = activeConnection.value?.type

    // Build database-specific CREATE DATABASE SQL
    const MYSQL_SET = new Set([
      'MYSQL',
      'MARIADB',
      'TIDB',
      'OCEANBASE',
      'TDSQL',
      'POLARDB',
      'DORIS',
      'SELECTDB',
      'STARROCKS',
      'DATABEND',
      'GOLDENDB',
      'MANTICORESEARCH',
      'SINGLESTOREMEMSQL',
      'CLOUDSQLMYSQL',
    ])
    const PG_SET = new Set([
      'POSTGRESQL',
      'COCKROACHDB',
      'REDSHIFT',
      'YUGABYTEDB',
      'TIMESCALEDB',
      'KINGBASEES',
      'GAUSSDB',
      'HIGHGO',
      'UXDB',
      'OPENGAUSS',
      'GBASE8C',
      'QUESTDB',
      'VASTBASE',
      'YASHANDB',
      'GREENPLUM',
      'ENTERPRISEDB',
      'CRATEDB',
      'MATERIALIZE',
      'ALLOYDB',
      'CLOUDSQLPG',
      'FUJITSUPG',
    ])
    const MSSQL_SET = new Set(['SQLSERVER', 'HANA'])

    let sql: string
    if (dbType && MYSQL_SET.has(dbType)) {
      sql = `CREATE DATABASE \`${name}\``
      if (options.charset)
        sql += ` CHARACTER SET ${options.charset}`
      if (options.collation)
        sql += ` COLLATE ${options.collation}`
    }
    else if (dbType && PG_SET.has(dbType)) {
      sql = `CREATE DATABASE "${name}"`
      if (options.encoding)
        sql += ` ENCODING '${options.encoding}'`
      if (options.locale)
        sql += ` LC_COLLATE '${options.locale}'`
    }
    else if (dbType && MSSQL_SET.has(dbType)) {
      sql = `CREATE DATABASE [${name}]`
    }
    else {
      sql = `CREATE DATABASE ${name}`
    }

    const result: ApiResponse<unknown> = await invoke('execute_query', {
      connectionId: connId,
      sql,
    })
    if (!isApiSuccess(result))
      throw new Error(result.error?.message || 'Unknown error')
    toast.success(t('sidebar.databases.actions.createObject.created', {
      type: t('sidebar.databases.actions.createObject.types.database'),
      name,
    }))
    createDatabaseDialogOpen.value = false
    await databaseStore.fetchDatabases(connId)
  }
  catch (err) {
    toast.error(t('sidebar.databases.actions.createObject.error', {
      error: String(err),
    }))
  }
  finally {
    isDatabaseActionExecuting.value = false
  }
}

async function handleCreateSchema(name: string) {
  const connId = getActiveConnectionId()
  const database = selectedDatabase.value
  if (!connId || !database)
    return
  isDatabaseActionExecuting.value = true
  try {
    const result: ApiResponse<unknown> = await invoke('execute_query', {
      connectionId: connId,
      sql: `CREATE SCHEMA ${name}`,
      database,
    })
    if (!isApiSuccess(result))
      throw new Error(result.error?.message || 'Unknown error')
    toast.success(t('sidebar.databases.actions.createObject.created', {
      type: t('sidebar.databases.actions.createObject.types.schema'),
      name,
    }))
    createSchemaDialogOpen.value = false
    if (connId === workspaceId.value)
      schemaTreeRef.value?.refresh()
  }
  catch (err) {
    toast.error(t('sidebar.databases.actions.createObject.error', {
      error: String(err),
    }))
  }
  finally {
    isDatabaseActionExecuting.value = false
  }
}

async function handleDropDatabase() {
  const connId = getActiveConnectionId()
  const dbName = selectedDatabase.value
  if (!connId || !dbName)
    return
  isDatabaseActionExecuting.value = true
  try {
    const dbType = activeConnection.value?.type
    const MYSQL_SET = new Set([
      'MYSQL',
      'MARIADB',
      'TIDB',
      'OCEANBASE',
      'TDSQL',
      'POLARDB',
      'DORIS',
      'SELECTDB',
      'STARROCKS',
      'DATABEND',
      'GOLDENDB',
      'MANTICORESEARCH',
      'SINGLESTOREMEMSQL',
      'CLOUDSQLMYSQL',
    ])
    const PG_SET = new Set([
      'POSTGRESQL',
      'COCKROACHDB',
      'REDSHIFT',
      'YUGABYTEDB',
      'TIMESCALEDB',
      'KINGBASEES',
      'GAUSSDB',
      'HIGHGO',
      'UXDB',
      'OPENGAUSS',
      'GBASE8C',
      'QUESTDB',
      'VASTBASE',
      'YASHANDB',
      'GREENPLUM',
      'ENTERPRISEDB',
      'CRATEDB',
      'MATERIALIZE',
      'ALLOYDB',
      'CLOUDSQLPG',
      'FUJITSUPG',
    ])
    const MSSQL_SET = new Set(['SQLSERVER', 'HANA'])

    let sql: string
    if (dbType && MYSQL_SET.has(dbType))
      sql = `DROP DATABASE \`${dbName}\``
    else if (dbType && PG_SET.has(dbType))
      sql = `DROP DATABASE "${dbName}"`
    else if (dbType && MSSQL_SET.has(dbType))
      sql = `DROP DATABASE [${dbName}]`
    else
      sql = `DROP DATABASE ${dbName}`

    const result: ApiResponse<unknown> = await invoke('execute_query', {
      connectionId: connId,
      sql,
    })
    if (!isApiSuccess(result))
      throw new Error(result.error?.message || 'Unknown error')
    toast.success(t('sidebar.databases.actions.dropDatabase.success', { name: dbName }))
    dropDatabaseDialogOpen.value = false
    const connectionTree = databaseStore.workspaceTrees[connId]
    if (connectionTree) {
      if (connectionTree.databaseFilter === dbName)
        connectionTree.databaseFilter = ''
      connectionTree.expandedDatabases = connectionTree.expandedDatabases.filter(name => name !== dbName)
      if (connectionTree.database === dbName) {
        connectionTree.database = ''
        connectionTree.schema = ''
      }
    }
    // Refresh database list and re-select a valid database after dropping
    if (connId === workspaceId.value && schemaTreeRef.value)
      await schemaTreeRef.value.refresh()
    else
      await databaseStore.fetchDatabases(connId, true)
  }
  catch (err) {
    toast.error(t('sidebar.databases.actions.dropDatabase.error', {
      error: String(err),
    }))
  }
  finally {
    isDatabaseActionExecuting.value = false
  }
}

function handleCreateTable(tableName: string, sql: string) {
  const connId = getActiveConnectionId()
  if (!connId)
    return

  const tab = tabStore.createTab(connId, selectedDatabase.value, selectedSchema.value)
  tabStore.updateTabName(tab.id, `${tableName}.sql`)
  tabStore.updateTabContent(tab.id, sql)
  createTableDialogOpen.value = false
  toast.success(t('sidebar.databases.actions.createTable.opened'))
}

function openTemplateTab(kind: string) {
  const connId = getActiveConnectionId()
  if (!connId)
    return

  const typeLabel = kind.replace('new', '').toUpperCase()
  const tab = tabStore.createTab(connId, selectedDatabase.value, selectedSchema.value)
  tabStore.updateTabName(tab.id, `new_${kind.replace('new', '').toLowerCase()}.sql`)
  tabStore.updateTabContent(tab.id, getTemplateSQL(kind))
  toast.info(t('sidebar.databases.actions.templateOpened', { type: typeLabel }))
}

function getTemplateSQL(kind: string): string {
  const qualified = selectedSchema.value
    ? `${selectedSchema.value}.`
    : ''

  switch (kind) {
    case 'newView':
      return [
        `CREATE VIEW ${qualified}your_view_name AS`,
        'SELECT',
        '  *',
        `FROM ${qualified}your_table`,
        'WHERE',
        '  your_condition;',
        '',
        `-- Note: Replace placeholders above before executing.`,
      ].join('\n')

    case 'newFunction':
      return [
        `CREATE OR REPLACE FUNCTION ${qualified}your_function_name()`,
        'RETURNS void',
        'LANGUAGE plpgsql',
        'AS $$',
        'BEGIN',
        '  -- TODO: Implement function body',
        '  -- E.g.: INSERT INTO audit_log (action) VALUES (\'your_action\');',
        'END;',
        '$$;',
        '',
        `-- Note: Replace placeholders above before executing.`,
      ].join('\n')

    case 'newProcedure':
      return [
        `CREATE OR REPLACE PROCEDURE ${qualified}your_procedure_name()`,
        'LANGUAGE plpgsql',
        'AS $$',
        'BEGIN',
        '  -- TODO: Implement procedure body',
        '  -- E.g.: UPDATE your_table SET updated_at = NOW() WHERE id = 1;',
        'END;',
        '$$;',
        '',
        `-- Note: Replace placeholders above before executing.`,
      ].join('\n')

    default:
      return '-- Select SQL to execute'
  }
}

function closeResultPanel() {
  showResultPanel.value = false
}
</script>

<template>
  <div class="h-full">
    <Teleport v-if="isPageActive && compactTree && workspaceId" to="#app-main-bar-actions" defer>
      <button
        type="button" class="ui-pressable flex items-center justify-center"
        :aria-label="t('components.databaseBrowser.title')" :aria-expanded="showTree"
        :data-mobile-back="showTree ? 'tree' : undefined"
        @click="showTree = !showTree"
      >
        <span class="i-lucide-panel-left h-5 w-5" aria-hidden="true" />
      </button>
    </Teleport>
    <Teleport v-if="isPageActive && tabStore.workspaceIds?.length" to="#app-main-bar-leading" defer>
      <ConnectionWorkspaceTabs
        ref="workspaceTabsRef"
        :ids="tabStore.workspaceIds"
        :active-id="workspaceId"
        :default-lead-width="DEFAULT_SIDEBAR_WIDTH"
        @select="focusWorkspace"
        @close="requestWorkspaceClose"
      />
    </Teleport>

    <div
      id="query-workspace"
      ref="workspacePanel"
      class="flex flex-col h-full"
      tabindex="-1"
      :role="workspaceId ? 'tabpanel' : undefined"
      :aria-labelledby="workspaceId ? `connection-workspace-${workspaceId}` : undefined"
    >
      <div class="flex flex-1 overflow-hidden">
        <!-- Sidebar -->
        <div
          v-show="!compactTree || showTree"
          class="query-sidebar bg-chrome flex shrink-0 flex-col relative"
          :style="{ width: compactTree ? '100%' : `${sidebarWidth}px` }"
        >
          <DatabaseTreeToolbar
            v-if="workspaceId && workspaceConnected"
            :connection-id="workspaceId"
            :connected="workspaceConnected"
            :database="selectedDatabase"
            :database-filter="tree?.databaseFilter ?? ''"
            :loading="schemaTreeRef?.loading"
            :search-open="tree?.searchOpen ?? false"
            @search="toggleTreeSearch"
            @select-database="schemaTreeRef?.selectDatabase($event)"
            @refresh="handleDatabaseRefresh"
            @action="handleDatabaseAction"
          />

          <DisconnectedWorkspaceCard
            v-if="workspaceId && !workspaceConnected"
            :connection="activeConnection"
            :status-label="workspaceStatusLabel"
            :connecting="workspaceConnecting"
            :failed="workspaceConnectionFailed"
            @reconnect="reconnectWorkspace"
          />

          <!-- Tree + Saved Queries split -->
          <SidebarSplitView
            class="flex-1 min-h-0"
            :bottom-open="!savedQueriesCollapsed"
          >
            <template #top>
              <KeepAlive :max="20">
                <SchemaTree
                  v-if="workspaceId"
                  v-show="workspaceConnected"
                  :key="workspaceTreeKey(workspaceId)"
                  ref="schemaTreeRef"
                  :connection-id="workspaceId"
                  @select-table="handleSelectTable"
                  @create-script="handleCreateScript"
                  @select-top-n="handleSelectTopN"
                  @view-structure="handleViewStructure"
                  @export-data="handleExportData"
                  @show-er-diagram="handleShowErDiagram"
                  @drop-table="handleDropTable"
                  @truncate-table="handleTruncateTable"
                  @open-ddl-tab="handleOpenDdlTab"
                  @open-query-tab="handleOpenQueryTab"
                />
              </KeepAlive>
            </template>
            <template #bottom>
              <SavedQueriesPanel
                ref="savedQueriesRef"
                v-model:collapsed="savedQueriesCollapsed"
                :connection-id="workspaceId"
                @open="handleOpenSavedQuery"
                @new-query="handleNewTab"
              />
            </template>
          </SidebarSplitView>

          <!-- Resize handle straddles the divider so the seam stays a single hairline -->
          <div v-if="!compactTree" class="w-2 translate-x-1/2 inset-y-0 right-0 absolute z-30">
            <ResizeHandle
              v-model="sidebarWidth"
              :label="t('common.resize.databaseSidebar')"
              grow="right"
              :min="200"
              :max="400"
              :initial="DEFAULT_SIDEBAR_WIDTH"
              class="h-full w-full"
            />
          </div>
        </div>

        <!-- Editor area -->
        <div v-show="!compactTree || !showTree" class="flex flex-1 flex-col overflow-hidden">
          <div v-if="!isOhos || workspaceTabs.length" class="query-command-row" :class="{ 'query-command-row--ohos': isOhos }">
            <QueryTabs
              ref="queryTabsRef"
              :tabs="workspaceTabs"
              :active-tab-id="activeTab?.id ?? null"
              :allow-new="Boolean(workspaceId)"
              @select="tabStore.setActiveTab"
              @close="handleTabClose"
              @close-force="handleTabCloseForce"
              @new="handleNewTab"
            />
            <TableViewTabs
              v-if="isOhos && activeViewKind === 'table' && activeTab?.tableView"
              :active="activeTab.tableView.subPage ?? 'data'"
              @select="updateTableSubPage(activeTab.id, $event)"
            />
            <!-- Query actions -->
            <div v-if="activeViewKind === 'editor' && activeTab" class="query-editor-toolbar text-xs text-muted-foreground px-2 bg-chrome flex shrink-0 gap-0.5 min-h-9 items-center">
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="text-emerald-600 h-7 w-7 dark:text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-40 dark:hover:bg-emerald-500/20"
                      :disabled="!activeTab || !workspaceConnected || activeTab.isExecuting || !activeTab.content.trim()"
                      :aria-label="t('pages.queries.editor.execute')"
                      @click="handleToolbarExecute"
                    >
                      <span class="i-lucide-play shrink-0 h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{{ t('pages.queries.editor.execute') }} ({{ t('pages.queries.shortcuts.execute', { key: modifierKey }) }})</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="text-violet-600 h-7 w-7 dark:text-violet-400 hover:bg-violet-500/10 disabled:opacity-40 dark:hover:bg-violet-500/20"
                      :disabled="!activeTab || !workspaceConnected || activeTab.orphanFromConnectionId || activeTab.isExplaining"
                      :aria-label="t('pages.queries.editor.explain')"
                      @click="handleExplainQuery"
                    >
                      <span class="i-lucide-line-chart shrink-0 h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{{ t('pages.queries.editor.explain') }} ({{ t('pages.queries.shortcuts.explain', { key: modifierKey }) }})</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              <div class="mx-0.5 bg-border h-4 w-px" />

              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="text-amber-600 h-7 w-7 dark:text-amber-400 hover:bg-amber-500/10 disabled:opacity-40 dark:hover:bg-amber-500/20"
                      :disabled="!activeTab || activeTab.orphanFromConnectionId"
                      :aria-label="t('pages.queries.editor.format')"
                      @click="handleToolbarFormat"
                    >
                      <span class="i-lucide-align-left shrink-0 h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{{ t('pages.queries.editor.format') }} ({{ t('pages.queries.shortcuts.format') }})</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              <div class="flex-1" />

              <!-- Download / Save As -->
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="text-sky-600 h-7 w-7 dark:text-sky-400 hover:bg-sky-500/10 disabled:opacity-40 dark:hover:bg-sky-500/20"
                      :disabled="!activeTab || !activeTab.content.trim()"
                      :aria-label="t('pages.queries.shortcuts.saveAs')"
                      @click="handleDownloadQuery"
                    >
                      <span class="i-lucide-download shrink-0 h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{{ t('pages.queries.shortcuts.saveAs', { key: modifierKey }) }}</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              <div
                v-if="isOhos"
                class="query-target text-xs text-muted-foreground ml-1 flex gap-1 min-w-0 items-center"
                :title="[activeConnection?.name, activeDatabase, activeSchema].filter(Boolean).join(' / ')"
              >
                <span class="i-lucide-database shrink-0 h-3.5 w-3.5" aria-hidden="true" />
                <span class="sr-only">{{ activeConnection?.name }}</span>
                <span class="truncate">{{ [activeDatabase, activeSchema].filter(Boolean).join(' / ') || activeConnection?.name }}</span>
              </div>
              <div v-else class="text-xs text-muted-foreground py-1 flex flex-wrap gap-x-2 min-w-0 items-center justify-end">
                <span v-if="activeConnection" class="font-medium break-all">{{ activeConnection.name }}</span>
                <span v-if="activeDatabase" class="break-all">/ {{ activeDatabase }}</span>
                <span v-if="activeSchema" class="text-muted-foreground break-all" :title="t('pages.queries.workspace.completionSchema')">· {{ activeSchema }}</span>
              </div>
            </div>
          </div>

          <div ref="tabStageRef" class="flex flex-1 flex-col min-h-0 overflow-hidden">
            <!-- Kept-alive table, ER diagram, and listing views preserve state across tab & workspace switches -->
            <KeepAlive :max="24">
              <DataTableView
                v-if="activeViewKind === 'table' && activeTab?.tableView"
                :key="`${activeTab.connectionId}-${activeTab.id}-${activeTab.tableView.database}-${activeTab.tableView.tableName}`"
                :connection-id="activeTab.connectionId || ''"
                :database="activeTab.tableView.database"
                :schema="activeTab.tableView.schema"
                :table-name="activeTab.tableView.tableName"
                :external-tabs="isOhos"
                :initial-sub-page="activeTab.tableView.subPage ?? 'data'"
                class="flex-1"
                @update:sub-page="(page) => activeTab && updateTableSubPage(activeTab.id, page)"
              />

              <ErDiagramView
                v-else-if="activeViewKind === 'er' && activeTab?.erDiagram"
                :key="activeTab.id"
                :connection-id="activeTab.connectionId || ''"
                :database="activeTab.erDiagram.database"
                :schema="activeTab.erDiagram.schema"
                class="flex-1"
                @open-table="handleOpenTableFromErDiagram"
              />

              <ListingTab
                v-else-if="activeViewKind === 'listing' && activeTab?.listingTab"
                :key="`${activeTab.connectionId}-${activeTab.id}-${activeTab.listingTab.type}-${activeTab.listingTab.database}`"
                :connection-id="activeTab.connectionId || ''"
                :database="activeTab.listingTab.database"
                :schema="activeTab.listingTab.schema ?? null"
                :type="activeTab.listingTab.type"
                :objects="listingTabObjects ?? []"
                :loading="listingTabObjects === null"
                :error="null"
                class="flex-1"
                @refresh="handleRefreshListingTab"
                @open-object="(obj: any) => handleOpenFromListing({ name: obj.name, type: obj.object_type, schema: obj.schema }, activeTab?.listingTab?.database || '')"
              />
            </KeepAlive>

            <!-- Offline / orphaned fallback for table, ER diagram, and listing tabs -->
            <div
              v-if="activeViewKind === 'table-offline' || activeViewKind === 'er-offline' || activeViewKind === 'listing-offline'"
              class="flex flex-1 items-center justify-center"
            >
              <div class="text-muted-foreground text-center">
                <span class="i-carbon-warning mx-auto mb-2 h-8 w-8 block" />
                <p class="text-sm">
                  {{ t('pages.queries.status.connectionLost') }}
                </p>
              </div>
            </div>

            <!-- Query editor area (kept mounted via v-show so SQLEditor's KeepAlive cache survives tab/workspace switches) -->
            <div v-show="activeViewKind === 'editor'" class="flex flex-1 flex-col min-h-0 overflow-hidden">
              <!-- Editor -->
              <div class="flex-1 overflow-hidden">
                <KeepAlive :max="24">
                  <SQLEditor
                    v-if="activeViewKind === 'editor' && activeTab"
                    ref="queryEditor"
                    :key="activeTab.id"
                    v-model="editorContent"
                    height="100%"
                    :dialect="activeMonacoDialect"
                    :cql="isCqlEditor"
                    :completion-context="completionContext"
                    :is-executing="activeTab.isExecuting"
                    :font-size="appStore.editorConfig.fontSize"
                    :tab-size="appStore.editorConfig.tabSize"
                    :word-wrap="appStore.editorConfig.wordWrap"
                    :minimap="appStore.editorConfig.showMinimap"
                    :show-line-numbers="appStore.editorConfig.showLineNumbers"
                    :format-sql="handleFormatSql"
                    @execute="(details) => executeQuery(details)"
                    @explain="handleExplainStatement"
                    @statement-not-found="toast.error(t('pages.queries.notifications.noStatementFound'))"
                    @save="handleSaveQuery"
                  />
                </KeepAlive>
                <div v-if="activeViewKind === 'editor' && !activeTab" class="flex h-full items-center justify-center">
                  <div class="px-6 text-center max-w-md">
                    <!-- Welcome message -->
                    <span class="i-carbon-document text-muted-foreground mx-auto mb-4 h-12 w-12 block" />
                    <p class="text-muted-foreground mb-4">
                      {{ getConnectionId() ? t('pages.queries.landing.ready') : t('pages.queries.noTab') }}
                    </p>

                    <!-- Action buttons -->
                    <div class="flex flex-col gap-2">
                      <Button v-if="workspaceId" :variant="workspaceConnected ? 'default' : 'outline'" size="sm" class="w-full" @click="handleNewTab">
                        {{ t('pages.queries.newTab') }}
                      </Button>
                      <Button v-if="!getConnectionId()" variant="outline" size="sm" class="w-full" @click="router.push('/connections')">
                        {{ t('pages.queries.landing.selectConnection') }}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Result Panel -->
              <Transition name="result-panel">
                <QueryResultPanel
                  v-if="activeViewKind === 'editor' && activeTab && showResultPanel"
                  :key="activeTab.id"
                  v-model:output-view="activeTab.outputView"
                  v-model:panel-height="activeTab.panelHeight"
                  :results="activeTab.results"
                  :error="activeTab.error"
                  :is-executing="activeTab.isExecuting"
                  :execution-time="activeTab.executionTime"
                  :sql="activeTab.lastExecutedSql ?? activeTab.content"
                  :connection-id="activeTab.connectionId || undefined"
                  :database="activeDatabase"
                  :schema="activeSchema"
                  :explain-plan="activeTab.explainPlan ?? null"
                  :is-explaining="activeTab.isExplaining ?? false"
                  :explain-error="activeTab.explainError ?? null"
                  @close="closeResultPanel"
                  @refresh="handleNewTab"
                />
              </Transition>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Destructive Action Confirmation Dialog (Drop/Truncate Table) -->
    <DestructiveConfirmDialog
      v-if="destructiveAction"
      v-model:open="destructiveDialogOpen"
      :title="destructiveAction.type === 'drop'
        ? t('components.destructiveDialog.dropTable.title')
        : t('components.destructiveDialog.truncateTable.title')"
      :message="destructiveAction.type === 'drop'
        ? t('components.destructiveDialog.dropTable.message', { table: destructiveTarget })
        : t('components.destructiveDialog.truncateTable.message', { table: destructiveTarget })"
      :detail="destructiveAction.type === 'drop'
        ? t('components.destructiveDialog.dropTable.detail')
        : t('components.destructiveDialog.truncateTable.detail')"
      :confirm-label="destructiveAction.type === 'drop'
        ? t('components.destructiveDialog.dropTable.confirm')
        : t('components.destructiveDialog.truncateTable.confirm')"
      keep-open-on-confirm
      :error="destructiveActionError"
      :loading="isDestructiveActionExecuting"
      @confirm="handleDestructiveConfirm"
      @close-auto-focus="restoreTableActionFocus"
    />

    <AlertDialog :open="Boolean(workspaceToClose)" @update:open="(open) => { if (!open && !savingWorkspace) workspaceToClose = null }">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ t('pages.queries.workspace.unsavedTitle') }}</AlertDialogTitle>
          <AlertDialogDescription>
            {{ t('pages.queries.workspace.unsavedMessage', { name: workspaceToClose && connectionStore.getConnectionById(workspaceToClose)?.name }) }}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel :disabled="savingWorkspace">
            {{ t('common.buttons.cancel') }}
          </AlertDialogCancel>
          <Button variant="outline" :disabled="savingWorkspace" @click="workspaceToClose && closeWorkspace(workspaceToClose)">
            {{ t('pages.queries.workspace.discard') }}
          </Button>
          <Button :disabled="savingWorkspace" @click="saveAndCloseWorkspace">
            {{ t('pages.queries.workspace.saveAll') }}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <!-- Create Database dialog -->
    <CreateDatabaseDialog
      :open="createDatabaseDialogOpen"
      :database-type="activeConnection?.type"
      @update:open="(v: boolean) => createDatabaseDialogOpen = v"
      @confirm="handleCreateDatabase"
    />

    <!-- Create Schema dialog -->
    <CreateObjectDialog
      :open="createSchemaDialogOpen"
      object-type="schema"
      @update:open="(v: boolean) => createSchemaDialogOpen = v"
      @confirm="handleCreateSchema"
    />

    <!-- Drop Database dialog -->
    <DropDatabaseDialog
      :open="dropDatabaseDialogOpen"
      :database-name="selectedDatabase"
      @update:open="(v: boolean) => dropDatabaseDialogOpen = v"
      @confirm="handleDropDatabase"
    />

    <!-- Create Table dialog -->
    <CreateTableDialog
      :open="createTableDialogOpen"
      :database="selectedDatabase"
      :schema="selectedSchema || null"
      :database-type="activeConnection?.type"
      @update:open="(v: boolean) => createTableDialogOpen = v"
      @create="handleCreateTable"
    />
  </div>
</template>

<style scoped>
.query-sidebar {
  border-right: 0.5px solid var(--workspace-divider, hsl(var(--border)));
}

.query-command-row {
  display: contents;
}

.query-command-row--ohos {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: stretch;
  background: hsl(var(--chrome));
  container-type: inline-size;
}

.query-command-row--ohos .query-tabs {
  flex: 1 1 200px;
  min-width: 0;
  height: auto;
  min-height: 35px;
}

.query-command-row--ohos .table-view-tabs {
  flex: 0 1 auto;
  max-width: 100%;
  border-bottom: 0.5px solid var(--workspace-divider, hsl(var(--border)));
}

.query-command-row--ohos .table-view-tabs :deep(button) {
  padding: 0 8px;
  min-height: 28px;
}

@container (max-width: 540px) {
  .query-command-row--ohos .table-view-tabs {
    flex: 1 0 100%;
    flex-wrap: wrap;
    justify-content: space-evenly;
  }

  .query-command-row--ohos .table-view-tabs :deep(button) {
    padding-inline: 4px;
  }
}

.query-command-row--ohos .query-editor-toolbar {
  min-width: 0;
  min-height: 35px;
  flex: 0 1 auto;
}

.query-target {
  max-width: clamp(96px, 20cqi, 200px);
}

@container (width < 460px) {
  .query-command-row--ohos .query-editor-toolbar {
    flex-basis: 100%;
  }
}

.query-editor-toolbar {
  border-bottom: 0.5px solid var(--workspace-divider, hsl(var(--border)));
}

@supports not (border-width: 0.5px) {
  .query-sidebar {
    border-right-width: 1px;
  }

  .query-editor-toolbar {
    border-bottom-width: 1px;
  }
}

.result-panel-enter-active {
  transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1);
}

.result-panel-leave-active {
  transition: opacity 110ms ease-out;
}

.result-panel-enter-from,
.result-panel-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .result-panel-enter-active,
  .result-panel-leave-active {
    transition: none;
  }
}
</style>
