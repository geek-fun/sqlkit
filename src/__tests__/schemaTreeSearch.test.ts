/** @jest-environment jsdom */
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import SchemaTree from '@/components/sidebar/SchemaTree.vue'

jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))

// Workspace tree state is reactive Pinia state in the app
const mockTree = reactive({
  database: '',
  databaseFilter: undefined as string | undefined,
  schema: '',
  expandedDatabases: [] as string[],
  openGroups: {} as Record<string, boolean>,
  searchOpen: false,
  search: '',
})

let mockCurrentDatabase = 'app'
const mockSetCurrentDatabase = jest.fn()
const mockFetchDatabases = jest.fn().mockResolvedValue(undefined)
const mockFetchSchemas = jest.fn().mockResolvedValue(undefined)
const mockFetchTables = jest.fn().mockResolvedValue(undefined)

jest.mock('@/store', () => ({
  ConnectionStatus: {
    DISCONNECTED: 'disconnected',
    CONNECTING: 'connecting',
    CONNECTED: 'connected',
    ERROR: 'error',
  },
  DatabaseType: { POSTGRESQL: 'postgresql' },
  useConnectionStore: () => ({
    getConnectionStatus: () => 'connected',
    getConnectionById: () => ({ type: 'postgresql' }),
    getCurrentDatabase: () => mockCurrentDatabase,
    setCurrentDatabase: mockSetCurrentDatabase,
  }),
  useDatabaseStore: () => ({
    metadata: {
      c1: {
        lastRefresh: new Date().toISOString(),
        databases: [
          { name: 'app', is_system: false },
        ],
        schemas: {
          app: ['public'],
        },
        tables: {
          'app.public': [
            { name: 'accounts' },
            { name: 'devices' },
          ],
        },
        objects: {},
      },
    },
    workspaceTree: () => mockTree,
    getSchemaObjects: () => ({ views: [], procedures: [], functions: [] }),
    fetchDatabases: mockFetchDatabases,
    fetchSchemas: mockFetchSchemas,
    fetchTables: mockFetchTables,
  }),
}))

jest.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

jest.mock('@/components/ui/button', () => ({
  Button: { template: '<button><slot /></button>' },
}))

jest.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: { template: '<div><slot /></div>' },
  DropdownMenuContent: { template: '<div><slot /></div>' },
  DropdownMenuItem: { template: '<button><slot /></button>' },
  DropdownMenuTrigger: { template: '<div><slot /></div>' },
}))

jest.mock('@/components/sidebar/TreeGroup.vue', () => ({
  default: { template: '<div><slot /></div>' },
}))

// Vue transitions advance on rAF; jsdom has none, so settle them on a timer
globalThis.requestAnimationFrame = (cb: (time: number) => void) =>
  setTimeout(() => cb(performance.now()), 0) as unknown as number

const mounted: { unmount: () => void }[] = []
const mountTree = async () => {
  const wrapper = mount(SchemaTree, {
    props: { connectionId: 'c1' },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

const searchInput = () => document.querySelector<HTMLInputElement>('input[aria-label="sidebar.search"]')

describe('schema tree search', () => {
  beforeEach(() => {
    mockCurrentDatabase = 'app'
    mockTree.database = ''
    mockTree.databaseFilter = undefined
    mockTree.expandedDatabases = []
    mockTree.searchOpen = false
    mockTree.search = ''
    mockSetCurrentDatabase.mockClear()
    mockFetchDatabases.mockClear()
    mockFetchSchemas.mockClear()
    mockFetchTables.mockClear()
  })

  afterEach(() => {
    mounted.splice(0).forEach(wrapper => wrapper.unmount())
    jest.restoreAllMocks()
  })

  it('focuses the search field without scrolling when the search opens', async () => {
    const focus = jest.spyOn(HTMLElement.prototype, 'focus')
    await mountTree()
    expect(searchInput()).toBeNull()

    mockTree.searchOpen = true
    await flushPromises()

    expect(searchInput()).not.toBeNull()
    expect(document.activeElement).toBe(searchInput())
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('removes the search field and clears the query when the search closes', async () => {
    await mountTree()
    mockTree.searchOpen = true
    await flushPromises()
    searchInput()!.value = 'acc'
    searchInput()!.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(mockTree.search).toBe('acc')

    mockTree.searchOpen = false
    await flushPromises()

    expect(searchInput()).toBeNull()
    expect(mockTree.search).toBe('')
  })

  it('requests a cache-resetting database refresh when refresh() is called', async () => {
    const wrapper = await mountTree()
    await (wrapper.vm as unknown as { refresh: () => Promise<void> }).refresh()

    expect(mockFetchDatabases).toHaveBeenCalledWith('c1', true)
  })

  it('does not refetch already-cached metadata on mount', async () => {
    mockTree.database = 'app'
    mockTree.expandedDatabases = ['app']
    const wrapper = await mountTree()

    expect(mockFetchDatabases).not.toHaveBeenCalled()
    expect(mockFetchSchemas).not.toHaveBeenCalled()
    expect(mockFetchTables).not.toHaveBeenCalled()
    expect((wrapper.vm as unknown as { loading: boolean }).loading).toBe(false)
    expect(mockTree.databaseFilter).toBe('app')
  })

  it('defaults the database selector to All Databases when the connection has no configured database', async () => {
    mockCurrentDatabase = ''
    await mountTree()

    expect(mockTree.databaseFilter).toBe('')
  })

  it('keeps All Databases when explicitly selected by the user', async () => {
    mockTree.databaseFilter = ''
    await mountTree()

    expect(mockTree.databaseFilter).toBe('')
  })
})
