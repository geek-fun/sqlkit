import type { Raw } from 'vue'
import type { Connection, ResultSet } from './sql'
import type { Group } from '@/components/sidebar/schemaGroups'
import type { PageSize } from '@/composables/pagination'
import { markRaw } from 'vue'
import { neighborTab } from '@/common/workspaceTabs'
import { createOperation } from './sql'

export type QueryTab = {
  readonly id: number
  readonly database: string
  operation: Raw<ReturnType<typeof createOperation>>
  stage: 'editor' | 'results'
  sql: string
  selection: string
  result?: ResultSet
  resultSql?: string
  executed?: string
  page: number
  pageSize?: PageSize
  selected?: number
  frozen: number
  scroll: number
  left: number
}

type Database = {
  favorites: string[]
  tables: string[]
  columns: string[]
}

type Tree = {
  database: string
  schema?: string
  relation?: { group: Group['name'], name: string }
  filter: string
  expanded: boolean
  schemas?: ResultSet
  objects: Partial<Record<Group['name'], ResultSet>>
  columns?: ResultSet
  openGroups: Partial<Record<Group['name'], boolean>>
  scroll: number
}

export type Session = {
  connection: Connection
  tree: Tree
  databases: Map<string, Database>
  tabs: QueryTab[]
  active: number | null
  nextId: number
}

function initialTree(connection: Connection): Tree {
  return {
    database: connection.database,
    filter: '',
    expanded: true,
    objects: {},
    openGroups: {},
    scroll: 0,
  }
}

export function newSession(connection: Connection): Session {
  const s: Session = {
    connection,
    tree: initialTree(connection),
    databases: new Map(),
    tabs: [],
    active: null,
    nextId: 1,
  }
  addTab(s)
  return s
}

export function databaseState(s: Session, database: string) {
  if (!s.databases.has(database)) {
    s.databases.set(database, {
      favorites: [],
      tables: [],
      columns: [],
    })
  }
  return s.databases.get(database)!
}

export function activeTab(s: Session) {
  return s.tabs.find(tab => tab.id === s.active)!
}

export function selectTab(s: Session, tab: QueryTab) {
  if (s.tabs.includes(tab))
    s.active = tab.id
}

export function addTab(s: Session, database = s.tree.database) {
  const id = s.nextId
  s.nextId += 1
  s.tabs = [
    ...s.tabs,
    {
      database,
      id,
      operation: markRaw(createOperation()),
      stage: 'editor',
      sql: '',
      selection: '',
      page: 0,
      frozen: 0,
      scroll: 0,
      left: 0,
    },
  ]
  s.active = id
  return activeTab(s)
}

export function openQuery(s: Session, sql: string, database = activeTab(s)?.database ?? s.tree.database) {
  const match = s.tabs.find(tab => tab.database === database && tab.sql === sql)
  const current = activeTab(s)
  const tab = match ?? (current && !current.sql && current.database === database
    ? current
    : addTab(s, database))
  s.active = tab.id
  tab.sql = sql
  tab.stage = 'editor'
  tab.selected = undefined
}

export function closeTab(s: Session, tab: QueryTab) {
  if (!s.tabs.includes(tab))
    return
  tab.operation.cancel(false)
  if (s.active === tab.id)
    s.active = neighborTab(s.tabs, tab.id)?.id ?? null
  s.tabs = s.tabs.filter(t => t.id !== tab.id)
}

export function stopSession(s: Session) {
  s.tabs.forEach(tab => tab.operation.cancel())
}

export function drafts(s: Session) {
  return s.tabs.filter(tab => tab.sql.trim() && !databaseState(s, tab.database).favorites.includes(tab.sql))
}

export function clearWorkspace(s: Session, save: boolean) {
  if (save) {
    for (const tab of drafts(s)) {
      const db = databaseState(s, tab.database)
      db.favorites = [
        tab.sql,
        ...db.favorites.filter(sql => sql !== tab.sql),
      ]
    }
  }
  s.active = null
  s.tabs = []
  s.tree = initialTree(s.connection)
}
