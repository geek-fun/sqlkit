<script setup lang="ts">
import type { TableInfo } from '@/store/databaseStore'
import { computed, onActivated, onDeactivated, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { ConnectionStatus, useConnectionStore, useDatabaseStore } from '@/store'
import { getDbCapabilities } from './dbCapabilities'
import TreeGroup from './TreeGroup.vue'

const props = defineProps<{
  connectionId: string
}>()

const emit = defineEmits<{
  selectTable: [table: TableInfo, database: string, schema?: string]
  createScript: [table: TableInfo, database: string, schema?: string]
  selectTopN: [table: TableInfo, database: string, schema?: string, n?: number]
  viewStructure: [table: TableInfo, database: string, schema?: string]
  exportData: [table: TableInfo, database: string, schema?: string]
  showErDiagram: [database: string, schema?: string]
  dropTable: [table: TableInfo, database: string, schema?: string]
  truncateTable: [table: TableInfo, database: string, schema?: string]
  openDdlTab: [name: string, type: string, database: string, schema?: string]
  openQueryTab: [database: string, schema?: string]
}>()

const { t } = useI18n()
const connectionStore = useConnectionStore()
const databaseStore = useDatabaseStore()
const tree = computed(() => databaseStore.workspaceTree(props.connectionId))
const metadata = computed(() => databaseStore.metadata[props.connectionId])
const isConnected = computed(() => connectionStore.getConnectionStatus(props.connectionId) === ConnectionStatus.CONNECTED)
const activeConnection = computed(() => connectionStore.getConnectionById(props.connectionId))
const capabilities = computed(() => activeConnection.value && getDbCapabilities(activeConnection.value.type))
const allDatabases = computed(() => Array.from(
  new Set(metadata.value?.databases.map(db => db.name)),
))
const visibleDatabases = computed(() => tree.value.databaseFilter && allDatabases.value.includes(tree.value.databaseFilter)
  ? [tree.value.databaseFilter]
  : allDatabases.value)
const loadingDatabases = ref(new Set<string>())
const loading = ref(false)
const searchInput = ref<InstanceType<typeof Input>>()
const scrollContainer = ref<HTMLElement>()
let savedScrollTop = 0
const menuDatabase = ref<string | null>(null)
const contextMenuTable = ref<{ table: TableInfo, database: string, schema?: string, x: number, y: number } | null>(null)
const groups = [
  {
    name: 'tables',
    type: 'TABLE',
    icon: 'i-lucide-table-properties',
    color: 'text-green-600',
    leaf: 'i-lucide-table text-green-500',
  },
  {
    name: 'views',
    type: 'VIEW',
    icon: 'i-lucide-eye',
    color: 'text-purple-600',
    leaf: 'i-lucide-eye text-purple-500',
  },
  {
    name: 'procedures',
    type: 'PROCEDURE',
    icon: 'i-lucide-terminal',
    color: 'text-blue-600',
    leaf: 'i-lucide-terminal text-blue-500',
  },
  {
    name: 'functions',
    type: 'FUNCTION',
    icon: 'i-lucide-function-square',
    color: 'text-amber-600',
    leaf: 'i-lucide-function-square text-amber-500',
  },
] as const

type Group = (typeof groups)[number]
type TreeItem = { name: string, object_type?: string }

const schemasFor = (database: string): (string | undefined)[] => {
  const schemas = metadata.value?.schemas[database] ?? []
  return schemas.some(schema => schema !== database)
    ? schemas
    : [undefined]
}

const selectScope = (database: string, schema?: string) => {
  tree.value.database = database
  tree.value.schema = schema ?? ''
}

const itemKey = (database: string, schema?: string, group?: Group, name?: string) => JSON.stringify([database, schema, group?.name, name])
const visibleGroups = computed(() => groups.filter(group => group.name === 'tables' || capabilities.value?.[group.name]))

const getItems = (group: Group, database: string, schema?: string): TreeItem[] => {
  const items = group.name === 'tables'
    ? (metadata.value?.tables[schema
        ? `${database}.${schema}`
        : database] ?? []).filter(item => item.table_type !== 'VIEW')
    : databaseStore.getSchemaObjects(props.connectionId, database, schema ?? database)?.[group.name] ?? []
  const query = tree.value.search?.trim().toLowerCase()
  return query
    ? items.filter(item => item.name.toLowerCase().includes(query))
    : items
}

const setGroup = (group: Group, database: string, schema: string | undefined, open: boolean) => {
  tree.value.openGroups[itemKey(database, schema, group)] = open
  if (open && group.name !== 'tables' && !databaseStore.getSchemaObjects(props.connectionId, database, schema ?? database))
    void databaseStore.fetchSchemaObjects(props.connectionId, database, schema ?? database)
}

const hasLoadedDatabase = (database: string) => Boolean(metadata.value?.schemas[database])

const databaseNeedsLoad = (database: string, refresh: boolean) => {
  if (refresh || !metadata.value?.schemas[database])
    return true
  return schemasFor(database).some((schema) => {
    const key = schema
      ? `${database}.${schema}`
      : database
    if (!metadata.value?.tables[key])
      return true
    const hasOpenObjectGroup = visibleGroups.value.some(
      group => group.name !== 'tables' && tree.value.openGroups[itemKey(database, schema, group)],
    )
    return hasOpenObjectGroup && !databaseStore.getSchemaObjects(props.connectionId, database, schema ?? database)
  })
}

const loadDatabase = async (database: string, refresh = false) => {
  if (loadingDatabases.value.has(database) || !databaseNeedsLoad(database, refresh))
    return
  loadingDatabases.value = new Set([
    ...Array.from(loadingDatabases.value),
    database,
  ])
  try {
    if (refresh || !metadata.value?.schemas[database])
      await databaseStore.fetchSchemas(props.connectionId, database)
    const schemas = schemasFor(database)
    await Promise.all(schemas.map(async (schema) => {
      const key = schema
        ? `${database}.${schema}`
        : database
      if (refresh || !metadata.value?.tables[key])
        await databaseStore.fetchTables(props.connectionId, database, schema)
      const hasOpenObjectGroup = visibleGroups.value.some(
        group => group.name !== 'tables' && tree.value.openGroups[itemKey(database, schema, group)],
      )
      if (hasOpenObjectGroup && (refresh || !databaseStore.getSchemaObjects(props.connectionId, database, schema ?? database)))
        await databaseStore.fetchSchemaObjects(props.connectionId, database, schema ?? database)
    }))
  }
  finally {
    loadingDatabases.value = new Set(Array.from(loadingDatabases.value).filter(name => name !== database))
  }
}

const toggleDatabase = (database: string) => {
  selectScope(database)
  if (tree.value.expandedDatabases.includes(database)) {
    tree.value.expandedDatabases = tree.value.expandedDatabases.filter(name => name !== database)
    return
  }
  tree.value.expandedDatabases = [...tree.value.expandedDatabases, database]
  void loadDatabase(database)
}

const selectDatabase = (database: string) => {
  if (database && !allDatabases.value.includes(database))
    return

  tree.value.databaseFilter = database
  if (!database)
    return

  connectionStore.setCurrentDatabase(props.connectionId, database)
  if (tree.value.database !== database)
    selectScope(database)
  if (!tree.value.expandedDatabases.includes(database))
    tree.value.expandedDatabases = [...tree.value.expandedDatabases, database]
  void loadDatabase(database)
}

const openDatabaseMenu = (database: string) => {
  selectScope(database)
  menuDatabase.value = database
}

const toggleSchema = (database: string, schema: string) => {
  selectScope(database, schema)
  const key = itemKey(database, schema)
  tree.value.openGroups[key] = !(tree.value.openGroups[key] ?? true)
}

const syncTreeSelection = () => {
  const defaultDatabase = connectionStore.getCurrentDatabase(props.connectionId)
  if (tree.value.databaseFilter === undefined) {
    if (allDatabases.value.length > 0) {
      tree.value.databaseFilter = defaultDatabase && allDatabases.value.includes(defaultDatabase)
        ? defaultDatabase
        : ''
    }
  }
  else if (tree.value.databaseFilter && !allDatabases.value.includes(tree.value.databaseFilter)) {
    tree.value.databaseFilter = ''
  }
  tree.value.expandedDatabases = tree.value.expandedDatabases.filter(database => allDatabases.value.includes(database))
  if (!allDatabases.value.includes(tree.value.database)) {
    tree.value.database = tree.value.databaseFilter
      || (allDatabases.value.includes(defaultDatabase)
        ? defaultDatabase
        : allDatabases.value[0] ?? '')
    tree.value.schema = ''
    if (tree.value.database && tree.value.expandedDatabases.length === 0)
      tree.value.expandedDatabases = [tree.value.database]
  }
  else if (tree.value.databaseFilter && !tree.value.expandedDatabases.includes(tree.value.databaseFilter)) {
    tree.value.expandedDatabases = [...tree.value.expandedDatabases, tree.value.databaseFilter]
  }
}

const loadTree = async (refresh: boolean) => {
  if (!isConnected.value || loading.value)
    return
  const needsDatabases = refresh || !metadata.value
  if (!needsDatabases) {
    syncTreeSelection()
    const databasesToLoad = tree.value.expandedDatabases.filter(
      database => allDatabases.value.includes(database) && databaseNeedsLoad(database, false),
    )
    if (databasesToLoad.length === 0)
      return
  }
  loading.value = true
  try {
    if (needsDatabases)
      await databaseStore.fetchDatabases(props.connectionId, refresh)
    syncTreeSelection()
    await Promise.all(
      tree.value.expandedDatabases
        .filter(database => allDatabases.value.includes(database))
        .map(database => loadDatabase(database, refresh)),
    )
  }
  finally {
    loading.value = false
  }
}

const needsStaleRefresh = () => {
  const lastConnected = activeConnection.value?.lastUsed?.getTime() ?? 0
  const lastRefresh = Date.parse(metadata.value?.lastRefresh ?? '')
  return Number.isNaN(lastRefresh) || lastConnected > lastRefresh
}

watch([
  isConnected,
  () => props.connectionId,
], ([connected, connId], [wasConnected, prevConnId] = [undefined, undefined]) => {
  if (!connected)
    return
  const reconnected = connId === prevConnId && wasConnected === false
  void loadTree(reconnected || needsStaleRefresh())
}, { immediate: true })

watch(() => tree.value.searchOpen, (open) => {
  if (open)
    searchInput.value?.$el.focus({ preventScroll: true })
  else
    tree.value.search = ''
}, { flush: 'post' })

const activateItem = (group: Group, item: TreeItem, database: string, schema?: string) => {
  if (group.name === 'tables')
    emit('selectTable', item, database, schema)
  else
    emit('openDdlTab', item.name, group.type, database, schema)
}

const selectItem = (group: Group, item: TreeItem, database: string, schema?: string) => {
  selectScope(database, schema)
  tree.value.selectedItem = itemKey(database, schema, group, item.name)
}

const showTableMenu = (event: MouseEvent, table: TableInfo, database: string, schema?: string) => {
  event.preventDefault()
  contextMenuTable.value = {
    table,
    database,
    schema,
    x: event.clientX,
    y: event.clientY,
  }
}

const closeContextMenus = () => {
  contextMenuTable.value = null
}

onActivated(() => {
  if (scrollContainer.value)
    scrollContainer.value.scrollTop = savedScrollTop
  if (isConnected.value && needsStaleRefresh())
    void loadTree(true)
})

onDeactivated(() => {
  savedScrollTop = scrollContainer.value?.scrollTop ?? 0
  menuDatabase.value = null
  closeContextMenus()
})

type ContextAction = 'viewData' | 'viewStructure' | 'selectTopN' | 'createScript' | 'exportData' | 'showErDiagram' | 'dropTable' | 'truncateTable'

const handleContextAction = (action: ContextAction) => {
  if (!contextMenuTable.value)
    return
  const { table, database, schema } = contextMenuTable.value
  const handlers: Record<ContextAction, () => void> = {
    viewData: () => emit('selectTable', table, database, schema),
    viewStructure: () => emit('viewStructure', table, database, schema),
    selectTopN: () => emit('selectTopN', table, database, schema, 100),
    createScript: () => emit('createScript', table, database, schema),
    exportData: () => emit('exportData', table, database, schema),
    showErDiagram: () => emit('showErDiagram', database, schema),
    dropTable: () => emit('dropTable', table, database, schema),
    truncateTable: () => emit('truncateTable', table, database, schema),
  }
  handlers[action]()
  closeContextMenus()
}

const refresh = () => loadTree(true)
defineExpose({ refresh, loading, selectDatabase })
</script>

<template>
  <div class="flex flex-col h-full relative" @click="closeContextMenus">
    <!-- Animating grid rows 0fr -> 1fr slides the strip open without measuring it -->
    <Transition name="tree-search">
      <div v-if="tree.searchOpen && isConnected" class="border-b grid grid-rows-[1fr]">
        <div class="min-h-0 overflow-hidden">
          <div class="px-2 py-1.5">
            <Input ref="searchInput" v-model="tree.search" :placeholder="t('sidebar.search')" :aria-label="t('sidebar.search')" class="text-body h-7" />
          </div>
        </div>
      </div>
    </Transition>
    <div v-if="isConnected" ref="scrollContainer" class="flex-1 overflow-x-hidden overflow-y-auto">
      <div v-for="database in visibleDatabases" :key="database">
        <div class="group flex items-center hover:bg-accent/40">
          <button
            type="button"
            class="text-body py-1 pl-2 flex flex-1 gap-1.5 min-w-0 cursor-pointer items-center"
            :class="{ 'font-medium': tree.database === database }"
            :aria-expanded="tree.expandedDatabases.includes(database)"
            :title="database"
            @click="toggleDatabase(database)"
            @contextmenu.prevent="openDatabaseMenu(database)"
            @keydown.shift.f10.prevent="openDatabaseMenu(database)"
          >
            <span class="i-lucide-chevron-right shrink-0 h-3 w-3" :class="{ 'rotate-90': tree.expandedDatabases.includes(database) }" />
            <span class="i-lucide-database text-yellow-500 shrink-0 h-3.5 w-3.5" />
            <span class="text-left flex-1 truncate">{{ database }}</span>
            <span v-if="loadingDatabases.has(database)" class="i-carbon-loading shrink-0 h-3 w-3 animate-spin" />
          </button>
          <DropdownMenu :open="menuDatabase === database" @update:open="(open) => { menuDatabase = open ? database : null }">
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" size="icon-xs" class="mr-1 opacity-0 shrink-0 data-[state=open]:opacity-100 focus-visible:opacity-100 group-hover:opacity-100" :aria-label="`${t('sidebar.actionMenu.label')} · ${database}`">
                <span class="i-carbon-overflow-menu-horizontal h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem @select="emit('openQueryTab', database)">
                {{ t('components.databaseBrowser.contextMenu.newQuery') }}
              </DropdownMenuItem>
              <DropdownMenuItem @select="emit('showErDiagram', database)">
                {{ t('components.databaseBrowser.contextMenu.showErDiagram') }}
              </DropdownMenuItem>
              <DropdownMenuItem @select="loadDatabase(database, true)">
                {{ t('components.databaseBrowser.contextMenu.refresh') }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div v-if="tree.expandedDatabases.includes(database) && (!loadingDatabases.has(database) || hasLoadedDatabase(database))" class="ml-4">
          <div v-for="schema in schemasFor(database)" :key="schema ?? ''">
            <div v-if="schema" class="group flex items-center">
              <button type="button" class="text-xs text-muted-foreground px-2 py-1 flex flex-1 gap-1.5 cursor-pointer items-center hover:bg-accent/40" :aria-expanded="tree.openGroups[itemKey(database, schema)] ?? true" @click="toggleSchema(database, schema)">
                <span class="i-lucide-chevron-right shrink-0 h-3 w-3" :class="{ 'rotate-90': tree.openGroups[itemKey(database, schema)] ?? true }" />
                <span class="i-lucide-folder-open text-sky-400 shrink-0 h-3.5 w-3.5" />
                <span class="text-left truncate">{{ schema }}</span>
              </button>
              <Button variant="ghost" size="icon-xs" class="mr-1 opacity-0 shrink-0 focus-visible:opacity-100 group-hover:opacity-100" :aria-label="`${t('components.databaseBrowser.contextMenu.newQuery')} · ${database}.${schema}`" @click="emit('openQueryTab', database, schema)">
                <span class="i-lucide-plus h-3.5 w-3.5" />
              </Button>
            </div>
            <div v-if="!schema || (tree.openGroups[itemKey(database, schema)] ?? true)" :class="{ 'ml-3': schema }">
              <TreeGroup
                v-for="group in visibleGroups"
                :key="group.name"
                :label="t(`sidebar.groups.${group.name}`)"
                :icon="group.icon"
                :icon-color="group.color"
                :count="getItems(group, database, schema).length"
                :open="tree.openGroups[itemKey(database, schema, group)] ?? group.name === 'tables'"
                @toggle="(open: boolean) => setGroup(group, database, schema, open)"
              >
                <button
                  v-for="item in getItems(group, database, schema)"
                  :key="item.name"
                  type="button"
                  class="text-body py-1 pl-6 pr-2 text-left flex gap-1.5 w-full cursor-pointer items-center hover:bg-accent/40"
                  :class="{ 'bg-primary/15 text-primary-text font-medium': tree.selectedItem === itemKey(database, schema, group, item.name) }"
                  :title="item.name"
                  @click="selectItem(group, item, database, schema)"
                  @dblclick="activateItem(group, item, database, schema)"
                  @keydown.enter.prevent="selectItem(group, item, database, schema); activateItem(group, item, database, schema)"
                  @contextmenu="group.name === 'tables' && showTableMenu($event, item, database, schema)"
                >
                  <span class="shrink-0 h-3.5 w-3.5" :class="item.object_type?.toUpperCase().includes('MATERIALIZED') ? 'i-lucide-layers text-indigo-500' : group.leaf" />
                  <span class="truncate">{{ item.name }}</span>
                </button>
                <p v-if="getItems(group, database, schema).length === 0" class="text-xs text-muted-foreground py-1 pl-6">
                  {{ t('sidebar.noObjects') }}
                </p>
              </TreeGroup>
            </div>
          </div>
        </div>
      </div>
      <p v-if="allDatabases.length === 0" class="text-xs text-muted-foreground px-3 py-2" role="status">
        {{ t(loading ? 'sidebar.loading' : 'sidebar.noDatabases') }}
      </p>
    </div>
    <!-- Click-away overlay: dismisses the context menu on any outside interaction -->
    <div
      v-if="contextMenuTable"
      class="inset-0 fixed z-40"
      @mousedown="closeContextMenus"
      @contextmenu.prevent="closeContextMenus"
    />

    <!-- Context Menu -->
    <div
      v-if="contextMenuTable"
      class="text-popover-foreground border rounded-md bg-popover w-48 shadow-md fixed z-50"
      :style="{ left: `${contextMenuTable.x}px`, top: `${contextMenuTable.y}px` }"
      @click.stop
    >
      <div class="p-1">
        <div
          class="text-sm px-2 py-1.5 rounded-sm flex cursor-pointer items-center hover:text-accent-foreground hover:bg-accent"
          @click="handleContextAction('viewData')"
        >
          <span class="i-carbon-data-table mr-2 h-3.5 w-3.5" />
          {{ t('components.databaseBrowser.contextMenu.viewData') }}
        </div>
        <div
          class="text-sm px-2 py-1.5 rounded-sm flex cursor-pointer items-center hover:text-accent-foreground hover:bg-accent"
          @click="handleContextAction('viewStructure')"
        >
          <span class="i-carbon-table mr-2 h-3.5 w-3.5" />
          {{ t('components.databaseBrowser.contextMenu.viewStructure') }}
        </div>
        <div
          class="text-sm px-2 py-1.5 rounded-sm flex cursor-pointer items-center hover:text-accent-foreground hover:bg-accent"
          @click="handleContextAction('selectTopN')"
        >
          <span class="i-carbon-arrow-down mr-2 h-3.5 w-3.5" />
          {{ t('components.databaseBrowser.contextMenu.selectTopN') }}
        </div>
        <div
          class="text-sm px-2 py-1.5 rounded-sm flex cursor-pointer items-center hover:text-accent-foreground hover:bg-accent"
          @click="handleContextAction('createScript')"
        >
          <span class="i-carbon-code mr-2 h-3.5 w-3.5" />
          {{ t('components.databaseBrowser.contextMenu.createScript') }}
        </div>
        <div class="my-1 bg-border h-px" />
        <div
          class="text-sm px-2 py-1.5 rounded-sm flex cursor-pointer items-center hover:text-accent-foreground hover:bg-accent"
          @click="handleContextAction('showErDiagram')"
        >
          <span class="i-carbon-diagram mr-2 h-3.5 w-3.5" />
          {{ t('components.databaseBrowser.contextMenu.showErDiagram') }}
        </div>
        <div
          class="text-sm px-2 py-1.5 rounded-sm flex cursor-pointer items-center hover:text-accent-foreground hover:bg-accent"
          @click="handleContextAction('exportData')"
        >
          <span class="i-carbon-download mr-2 h-3.5 w-3.5" />
          {{ t('components.databaseBrowser.contextMenu.exportData') }}
        </div>
        <div class="my-1 bg-border h-px" />
        <div
          class="text-sm text-destructive-text px-2 py-1.5 rounded-sm flex cursor-pointer items-center hover:text-destructive-text hover:bg-destructive/10"
          @click="handleContextAction('dropTable')"
        >
          <span class="i-carbon-trash-can mr-2 shrink-0 h-3.5 w-3.5" />
          {{ t('components.databaseBrowser.contextMenu.dropTable') }}
        </div>
        <div
          class="text-sm text-destructive-text px-2 py-1.5 rounded-sm flex cursor-pointer items-center hover:text-destructive-text hover:bg-destructive/10"
          @click="handleContextAction('truncateTable')"
        >
          <span class="i-carbon-clean mr-2 shrink-0 h-3.5 w-3.5" />
          {{ t('components.databaseBrowser.contextMenu.truncateTable') }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tree-search-enter-active,
.tree-search-leave-active {
  transition:
    grid-template-rows 160ms ease-out,
    opacity 160ms ease-out;
}

.tree-search-enter-from,
.tree-search-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .tree-search-enter-active,
  .tree-search-leave-active {
    transition: none;
  }
}
</style>
