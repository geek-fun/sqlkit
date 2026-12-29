import { createPinia, setActivePinia } from 'pinia'
import { useHistoryStore } from '@/store/historyStore'
import { useTabStore } from '@/store/tabStore'

jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))

jest.mock('@/datasources', () => ({
  storeApi: {
    get: jest.fn().mockResolvedValue([]),
    set: jest.fn(),
  },
}))

const invoke = jest.requireMock('@tauri-apps/api/core').invoke as jest.Mock

Object.defineProperty(globalThis, 'crypto', {
  value: {
    randomUUID: jest.fn(() => 'mock-uuid-123'),
  },
})

describe('tabStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    jest.clearAllMocks()
    let counter = 0
    ;(crypto.randomUUID as jest.Mock).mockImplementation(() => `uuid-${++counter}`)
  })

  it('opens scoped private tabs without execution and only suspends the owner’s dirty tabs', () => {
    const tabs = useTabStore()
    const normal = tabs.createTab('one')
    tabs.openSyncedQuery('one', 'select 42', 'alice', 'inventory')
    const privateId = tabs.activeTabId!
    expect(tabs.activeTab).toMatchObject({ database: 'inventory', content: 'select 42', syncOwner: 'alice' })
    expect(tabs.unsavedWorkspace('alice')).toEqual([])
    tabs.updateTabContent(privateId, 'select 44')
    tabs.openSyncedQuery('two', 'select 99', 'bob')
    expect(tabs.unsavedWorkspace('alice')).toEqual(['select 44'])
    tabs.detachWorkspace('alice')
    expect(tabs.tabs.map(tab => tab.content)).toEqual(['', 'select 99'])
    expect(tabs.activeWorkspaceId).toBe('two')
    expect(tabs.activeTab?.content).toBe('select 99')
    expect(tabs.tabs[0].id).toBe(normal.id)
    expect(invoke).not.toHaveBeenCalled()
  })

  it.each([true, false])('keeps encrypted SQL out of local history on execution (success %s)', async (success) => {
    const tabs = useTabStore()
    const history = jest.spyOn(useHistoryStore(), 'addEntry')
    tabs.openSyncedQuery('one', 'SELECT 99', 'alice', 'db')
    if (success) {
      invoke.mockResolvedValueOnce({
        status: 'success',
        data: { rows: [], columns: [] },
      })
    }
    else {
      invoke.mockRejectedValueOnce(new Error('disconnected'))
    }
    await tabs.executeQuery(tabs.activeTabId!)
    expect(invoke).toHaveBeenCalledWith('execute_query', { connectionId: 'one', sql: 'SELECT 99', database: 'db' })
    expect(history).not.toHaveBeenCalled()
  })

  describe('initial state', () => {
    it('should have empty tabs and no active tab', () => {
      const store = useTabStore()

      expect(store.tabs).toEqual([])
      expect(store.activeTabId).toBeNull()
    })
  })

  describe('createTab', () => {
    it('should create a new tab with correct defaults', () => {
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      const store = useTabStore()

      const tab = store.createTab('conn-1')

      expect(tab).toEqual({
        id: 'tab-1',
        name: 'Query 1',
        content: '',
        connectionId: 'conn-1',
        database: undefined,
        isExecuting: false,
        hasUnsavedChanges: false,
      })
      expect(store.tabs).toHaveLength(1)
      expect(store.activeTabId).toBe('tab-1')
    })

    it('should create tab with database', () => {
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      const store = useTabStore()

      const tab = store.createTab('conn-1', 'mydb')

      expect(tab.database).toBe('mydb')
    })

    it('should increment tab name based on count', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      const tab2 = store.createTab('conn-1')

      expect(tab2.name).toBe('Query 2')
    })
  })

  describe('connection workspaces', () => {
    it('restores the last child selection without changing another workspace’s tabs', () => {
      const store = useTabStore()
      store.restoreWorkspaces(['first', 'second'])
      store.openWorkspace('first')
      const table = store.openTableViewTab('first', 'inventory', 'orders')
      const query = store.createTab('first', 'archive')
      store.updateTabContent(query.id, 'SELECT 1')
      store.openWorkspace('second')
      const other = store.createTab('second', 'testdb')

      store.openWorkspace('first')
      expect(store.workspaceIds).toEqual(['first', 'second'])
      expect(store.activeTabId).toBe(query.id)
      expect(store.tabsForWorkspace('first')).toEqual([
        table,
        expect.objectContaining({ id: query.id, content: 'SELECT 1' }),
      ])

      store.closeWorkspace('first')
      expect(store.activeWorkspaceId).toBe('second')
      expect(store.activeTabId).toBe(other.id)
      expect(store.tabs).toEqual([other])
    })

    it('restores old tabs under their original connection and preserves drafts from deleted connections', () => {
      const store = useTabStore()
      const legacy = store.createTab('first', 'inventory')
      const deleted = store.createTab('deleted')
      store.updateTabContent(deleted.id, 'SELECT 2')
      store.tabById(legacy.id)!.orphanFromConnectionId = 'first'
      store.restoreWorkspaces(['first'])

      expect(store.workspaceIds).toEqual(['first'])
      expect(store.activeTabId).toBe(legacy.id)
      expect(store.activeTab?.orphanFromConnectionId).toBeUndefined()
      expect(store.tabsForWorkspace(null)).toEqual([
        expect.objectContaining({ id: deleted.id, orphanFromConnectionId: 'deleted', content: 'SELECT 2' }),
      ])

      store.closeWorkspace('first')
      store.restoreWorkspaces(['first'])
      expect(store.workspaceIds).toEqual([])
      expect(store.activeTabId).toBe(deleted.id)
    })

    it('migrates an active legacy orphan to its restored workspace and drops dead non-draft tabs on deleted connections', () => {
      const store = useTabStore()
      const firstTab = store.createTab('first', 'inventory')
      const migratedActive = store.createTab(undefined, 'accounting')
      store.tabById(migratedActive.id)!.orphanFromConnectionId = 'second'
      store.setActiveTab(migratedActive.id)
      store.restoreWorkspaces(['first', 'second'])

      expect(store.workspaceIds).toEqual(['first', 'second'])
      expect(store.activeWorkspaceId).toBe('second')
      expect(store.activeTabId).toBe(migratedActive.id)
      expect(store.workspaceTabs.second).toBe(migratedActive.id)
      expect(store.workspaceTabs['']).toBeUndefined()

      // Delete 'second' while it has tableView, ER diagram, clean query, and two unsaved drafts
      store.openTableViewTab('second', 'accounting', 'payments')
      store.openErDiagramTab('second', 'accounting')
      store.createTab('second', 'accounting')
      const draft1 = store.createTab('second', 'accounting')
      store.updateTabContent(draft1.id, 'SELECT 1')
      const draft2 = store.createTab('second', 'accounting')
      store.updateTabContent(draft2.id, 'SELECT 2')
      store.setActiveTab(draft2.id)

      store.restoreWorkspaces(['first'])
      expect(store.workspaceIds).toEqual(['first'])
      expect(store.activeWorkspaceId).toBe('first')
      expect(store.activeTabId).toBe(firstTab.id)
      expect(store.workspaceTabs.second).toBeUndefined()
      expect(store.tabsForWorkspace(null).map(tab => tab.id)).toEqual([draft1.id, draft2.id])

      store.closeWorkspace('first')
      expect(store.activeTabId).toBe(draft2.id)
    })
  })

  describe('openTableViewTab', () => {
    it('creates new table view tab', () => {
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      const store = useTabStore()

      const tab = store.openTableViewTab('conn-1', 'mydb', 'users', 'public')

      expect(tab.name).toBe('users')
      expect(tab.tableView).toEqual({
        tableName: 'users',
        database: 'mydb',
        schema: 'public',
        subPage: 'data',
      })
      expect(tab.connectionId).toBe('conn-1')
      expect(tab.database).toBe('mydb')
      expect(store.activeTabId).toBe('tab-1')
    })

    it('opens a table view tab on the requested sub-page', () => {
      const store = useTabStore()

      const tab = store.openTableViewTab('conn-1', 'mydb', 'users', 'public', 'schema')

      expect(tab.tableView?.subPage).toBe('schema')
    })

    it('switches an existing table view tab to the requested sub-page', () => {
      const store = useTabStore()
      const tab = store.openTableViewTab('conn-1', 'mydb', 'users', 'public')
      expect(tab.tableView?.subPage).toBe('data')

      const reopened = store.openTableViewTab('conn-1', 'mydb', 'users', 'public', 'schema')

      expect(reopened.id).toBe(tab.id)
      expect(reopened.tableView?.subPage).toBe('schema')
    })

    it('switches to existing table view tab', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.openTableViewTab('conn-1', 'mydb', 'users', 'public')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-1')

      const tab = store.openTableViewTab('conn-1', 'mydb', 'users', 'public')

      expect(store.tabs).toHaveLength(2)
      expect(store.activeTabId).toBe('tab-1')
      expect(tab.id).toBe('tab-1')
    })

    it('creates separate tabs for different tables', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.openTableViewTab('conn-1', 'mydb', 'users')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.openTableViewTab('conn-1', 'mydb', 'orders')

      expect(store.tabs).toHaveLength(2)
    })

    it('creates separate tabs for same table in different schemas', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.openTableViewTab('conn-1', 'mydb', 'users', 'public')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.openTableViewTab('conn-1', 'mydb', 'users', 'private')

      expect(store.tabs).toHaveLength(2)
    })

    it('creates separate tabs for same table in different databases', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.openTableViewTab('conn-1', 'db1', 'users')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.openTableViewTab('conn-1', 'db2', 'users')

      expect(store.tabs).toHaveLength(2)
    })

    it('creates separate tabs for same table on different connections', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.openTableViewTab('conn-1', 'mydb', 'users')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.openTableViewTab('conn-2', 'mydb', 'users')

      expect(store.tabs).toHaveLength(2)
    })

    it('handles table view without schema', () => {
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      const store = useTabStore()

      const tab = store.openTableViewTab('conn-1', 'mydb', 'users')

      expect(tab.tableView?.schema).toBeUndefined()
    })
  })

  describe('openErDiagramTab', () => {
    it('creates a tab with erDiagram metadata', () => {
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      const store = useTabStore()

      const tab = store.openErDiagramTab('conn-1', 'testdb', 'public')

      expect(tab.connectionId).toBe('conn-1')
      expect(tab.database).toBe('testdb')
      expect(tab.schema).toBe('public')
      expect(tab.erDiagram).toBeDefined()
      expect(tab.erDiagram!.database).toBe('testdb')
      expect(tab.erDiagram!.schema).toBe('public')
      expect(tab.name).toContain('ER Diagram')
      expect(tab.isExecuting).toBe(false)
      expect(store.activeTabId).toBe(tab.id)
      expect(tab.hasUnsavedChanges).toBe(false)
      expect(tab.content).toBe('')
    })

    it('creates a tab without schema', () => {
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      const store = useTabStore()

      const tab = store.openErDiagramTab('conn-1', 'testdb')

      expect(tab.schema).toBeUndefined()
      expect(tab.erDiagram!.schema).toBeUndefined()
      expect(tab.name).toBe('ER Diagram - testdb')
    })

    it('creates separate tabs for different databases', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.openErDiagramTab('conn-1', 'testdb', 'public')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')

      store.openErDiagramTab('conn-1', 'otherdb', 'public')

      expect(store.tabs).toHaveLength(2)
    })

    it('creates separate tabs for different connections', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.openErDiagramTab('conn-1', 'testdb', 'public')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')

      store.openErDiagramTab('conn-2', 'testdb', 'public')

      expect(store.tabs).toHaveLength(2)
    })
  })

  describe('closeTab', () => {
    it('should remove tab from tabs', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      store.closeTab('tab-1')

      expect(store.tabs).toHaveLength(0)
      expect(store.activeTabId).toBeNull()
    })

    it('should set previous tab as active when closing active tab', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-1')

      store.closeTab('tab-2')

      expect(store.activeTabId).toBe('tab-1')
    })

    it('should not affect other tabs when closing non-active tab', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-1')

      store.closeTab('tab-1')

      expect(store.tabs).toHaveLength(1)
      expect(store.activeTabId).toBe('tab-2')
    })

    it('should handle closing non-existent tab', () => {
      const store = useTabStore()

      store.closeTab('non-existent')

      expect(store.tabs).toHaveLength(0)
    })

    it('sets next tab active when closing first tab if it is active', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-3')
      store.createTab('conn-1')
      store.setActiveTab('tab-1')

      store.closeTab('tab-1')

      expect(store.activeTabId).toBe('tab-2')
    })
  })

  describe('closeAllTabs', () => {
    it('should remove all tabs', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-1')

      store.closeAllTabs()

      expect(store.tabs).toHaveLength(0)
      expect(store.activeTabId).toBeNull()
    })
  })

  describe('closeTabsForConnection', () => {
    it('should close only tabs for specified connection', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-2')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-3')
      store.createTab('conn-1')

      store.closeTabsForConnection('conn-1')

      expect(store.tabs).toHaveLength(1)
      expect(store.tabs[0].connectionId).toBe('conn-2')
    })

    it('should update active tab if needed', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-2')
      store.setActiveTab('tab-1')

      store.closeTabsForConnection('conn-1')

      expect(store.activeTabId).toBe('tab-2')
    })
  })

  describe('updateTabContent', () => {
    it('should update tab content and mark as unsaved', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      store.updateTabContent('tab-1', 'SELECT * FROM users')

      expect(store.tabs[0].content).toBe('SELECT * FROM users')
      expect(store.tabs[0].hasUnsavedChanges).toBe(true)
    })

    it('should not throw for non-existent tab', () => {
      const store = useTabStore()

      expect(() => store.updateTabContent('non-existent', 'content')).not.toThrow()
    })
  })

  describe('updateTabName', () => {
    it('should update tab name', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      store.updateTabName('tab-1', 'My Query')

      expect(store.tabs[0].name).toBe('My Query')
    })
  })

  describe('setActiveTab', () => {
    it('should set active tab id', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-1')

      store.setActiveTab('tab-1')

      expect(store.activeTabId).toBe('tab-1')
    })

    it('should not set active tab if tab does not exist', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      store.setActiveTab('non-existent')

      expect(store.activeTabId).toBe('tab-1')
    })
  })

  describe('markTabSaved', () => {
    it('should mark tab as saved', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')
      store.updateTabContent('tab-1', 'content')
      expect(store.tabs[0].hasUnsavedChanges).toBe(true)

      store.markTabSaved('tab-1')

      expect(store.tabs[0].hasUnsavedChanges).toBe(false)
    })

    it('should update filePath when provided', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      store.markTabSaved('tab-1', '/path/to/my-query.sql')

      expect(store.tabs[0].filePath).toBe('/path/to/my-query.sql')
      expect(store.tabs[0].name).toBe('my-query.sql')
    })

    it('should keep .sql extension in name', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      store.markTabSaved('tab-1', '/path/to/query.sql')

      expect(store.tabs[0].name).toBe('query.sql')
    })

    it('handles path without slashes', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      store.markTabSaved('tab-1', 'query.sql')

      expect(store.tabs[0].name).toBe('query.sql')
    })
  })

  describe('clearResults', () => {
    it('should clear tab results, error, and execution time', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')
      store.tabs[0].results = { columns: [], rows: [], rowCount: 0 }
      store.tabs[0].error = 'Some error'
      store.tabs[0].executionTime = 100

      store.clearResults('tab-1')

      expect(store.tabs[0].results).toBeUndefined()
      expect(store.tabs[0].error).toBeUndefined()
      expect(store.tabs[0].executionTime).toBeUndefined()
    })
  })

  describe('executeQuery', () => {
    it('should execute query and store results', async () => {
      const mockResult = {
        columns: ['id', 'name'],
        rows: [
          { id: 1, name: 'Test' },
        ],
        rowCount: 1,
      }
      invoke.mockResolvedValue({
        status: 'success',
        data: mockResult,
      })

      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')
      store.updateTabContent('tab-1', 'SELECT * FROM users')

      await store.executeQuery('tab-1')

      expect(invoke).toHaveBeenCalledWith('execute_query', {
        connectionId: 'conn-1',
        sql: 'SELECT * FROM users',
        database: null,
      })
      expect(store.tabs[0].results).toEqual(mockResult)
      expect(store.tabs[0].isExecuting).toBe(false)
      expect(store.tabs[0].executionTime).toBeDefined()
    })

    it('should set error on failure', async () => {
      invoke.mockRejectedValue(new Error('Query failed'))

      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')
      store.updateTabContent('tab-1', 'INVALID SQL')

      await store.executeQuery('tab-1')

      expect(store.tabs[0].error).toBe('Error: Query failed')
      expect(store.tabs[0].isExecuting).toBe(false)
    })

    it('should not execute for non-existent tab', async () => {
      const store = useTabStore()

      await store.executeQuery('non-existent')

      expect(invoke).not.toHaveBeenCalled()
    })

    it('should not execute empty SQL', async () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')
      store.updateTabContent('tab-1', '   ')

      await store.executeQuery('tab-1')

      expect(invoke).not.toHaveBeenCalled()
    })

    it('should use provided SQL instead of tab content', async () => {
      invoke.mockResolvedValue({
        status: 'success',
        data: { columns: [], rows: [], rowCount: 0 },
      })

      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')
      store.updateTabContent('tab-1', 'SELECT * FROM users')

      await store.executeQuery('tab-1', 'SELECT 1')

      expect(invoke).toHaveBeenCalledWith('execute_query', expect.objectContaining({
        sql: 'SELECT 1',
      }))
    })

    it('should clear previous error before execution', async () => {
      invoke.mockResolvedValue({
        status: 'success',
        data: { columns: [], rows: [], rowCount: 0 },
      })

      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')
      store.tabs[0].error = 'Previous error'
      store.updateTabContent('tab-1', 'SELECT 1')

      await store.executeQuery('tab-1')

      expect(store.tabs[0].error).toBeUndefined()
    })

    it('passes database to execute_query', async () => {
      invoke.mockResolvedValue({
        status: 'success',
        data: { columns: [], rows: [], rowCount: 0 },
      })

      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1', 'mydb')
      store.updateTabContent('tab-1', 'SELECT 1')

      await store.executeQuery('tab-1')

      expect(invoke).toHaveBeenCalledWith('execute_query', expect.objectContaining({
        database: 'mydb',
      }))
    })
  })

  describe('getters', () => {
    it('activeTab getter should return active tab', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      expect(store.activeTab?.id).toBe('tab-1')
    })

    it('activeTab getter should return undefined when no active tab', () => {
      const store = useTabStore()

      expect(store.activeTab).toBeUndefined()
    })

    it('tabById getter should find tab by id', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValue('tab-1')
      store.createTab('conn-1')

      expect(store.tabById('tab-1')?.id).toBe('tab-1')
      expect(store.tabById('non-existent')).toBeUndefined()
    })

    it('unsavedTabs getter should return tabs with unsaved changes', () => {
      const store = useTabStore()
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-1')
      store.updateTabContent('tab-1', 'modified')

      expect(store.unsavedTabs).toHaveLength(1)
      expect(store.unsavedTabs[0].id).toBe('tab-1')
    })

    it('tabCount getter should return number of tabs', () => {
      const store = useTabStore()

      expect(store.tabCount).toBe(0)

      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-1')
      store.createTab('conn-1')
      ;(crypto.randomUUID as jest.Mock).mockReturnValueOnce('tab-2')
      store.createTab('conn-1')

      expect(store.tabCount).toBe(2)
    })
  })
})
