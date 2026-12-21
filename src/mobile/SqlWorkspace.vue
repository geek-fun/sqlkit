<script setup lang="ts">
import type { Session } from './session'
import type { ResultSet } from './sql'
import {
  BookOpen,
  CodeXml,
  Columns2,
  Database,
  History,
  ListTree,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Search,
  Square,
  Star,
  Undo2,
} from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'
import { filterItems } from '@/components/sidebar/filterItems'
import TreeGroup from '@/components/sidebar/TreeGroup.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useHistoryStore } from '@/store/historyStore'
import { labels as m } from './messages'
import QueryTabs from './QueryTabs.vue'
import Results from './Results.vue'
import { activeTab, addTab, databaseState, openQuery } from './session'
import Sheet from './Sheet.vue'
import { quote, useOperation } from './sql'
import SqlEditor from './SqlEditor.vue'

const props = defineProps<{
  session: Session
  compact: boolean
  split: boolean
  hidden: boolean
}>()
const target = computed(() => props.session.connection)
const tree = computed(() => props.session.tree)
const catalogList = ref<HTMLElement>()
const state = computed(() => activeTab(props.session))
const db = computed(() => databaseState(props.session, state.value.database))
const history = useHistoryStore()
const recent = computed(() => [
  ...new Set(history.entries.filter(e => e.connectionId === target.value.id && e.database === state.value.database).map(e => e.sql)),
].slice(0, 30))
const input = ref<InstanceType<typeof SqlEditor>>()
const tabs = ref<InstanceType<typeof QueryTabs>>()
const menu = ref<'tools' | 'databases'>()
const templates = [
  'SELECT 1',
  'SELECT * FROM  LIMIT 100',
  'SELECT COUNT(*) FROM ',
  'SELECT * FROM  WHERE  IS NOT NULL LIMIT 100',
]
const tokens = [
  'SELECT',
  '*',
  'FROM',
  'WHERE',
  '=',
  'AND',
  'ORDER BY',
  'DESC',
  'LIMIT',
  '100',
  ',',
  '(',
  ')',
  '\'',
  ';',
]
const busy = computed(() => state.value?.operation.busy.value ?? false)
const error = computed(() => state.value.operation.error.value)
function cancel() {
  state.value.operation.cancel()
}
const metadata = useOperation()
const databaseList = ref<ResultSet>()
const level = computed<'schemas' | 'tables' | 'columns'>(() => tree.value.table
  ? 'columns'
  : tree.value.schema ? 'tables' : 'schemas')
const items = computed(() => tree.value[level.value])
const rows = (key: typeof level.value) => filterItems(tree.value[key]?.rows ?? [], key === level.value
  ? tree.value.filter
  : undefined, row => row[0] ?? '').filter((row): row is [string, ...(string | null)[]] => !!row[0])
const schemas = computed(() => rows('schemas'))
const tables = computed(() => rows('tables'))
const columns = computed(() => rows('columns'))
const selection = computed(() => state.value?.selected !== undefined)
const ready = computed(() => state.value.sql.trim().length > 0)
const saved = computed(() => db.value.favorites.includes(state.value.sql))
const resultVisible = computed(() => !!state.value?.result && state.value.resultSql === state.value.sql)
const results = ref<InstanceType<typeof Results>>()
const showResults = computed(() => resultVisible.value && (selection.value || props.split || state.value.stage === 'results'))
const showEditor = computed(() => props.split || !showResults.value)
const browsing = ref(false)
const catalog = computed(() => props.split ? tree.value.expanded : browsing.value)
function insert(text: string, token = false) {
  if (busy.value)
    return
  if (!state.value || (!token && tree.value.database !== state.value.database))
    addTab(props.session)
  state.value.stage = 'editor'
  if (!props.split)
    browsing.value = false
  void nextTick(() => input.value?.insert(text, token))
}
function fill(sql: string, template = false) {
  menu.value = undefined
  openQuery(props.session, sql)
  void nextTick(() => {
    if (template) {
      input.value?.move(sql.includes('  ')
        ? sql.indexOf('  ') + 1
        : sql.length)
    }
    input.value?.focus()
  })
}
function favorite() {
  const w = db.value
  const sql = state.value.sql
  w.favorites = saved.value
    ? w.favorites.filter(item => item !== sql)
    : [sql, ...w.favorites]
}
function execute() {
  if (!ready.value || busy.value || props.hidden)
    return
  const w = state.value
  const { id: connectionId, name: connectionName } = target.value
  const started = Date.now()
  const sql = w.selection.trim()
    ? w.selection
    : w.sql
  const record = (status: 'success' | 'error') => history.addEntry({
    connectionId,
    connectionName,
    sql,
    database: w.database,
    timestamp: Date.now(),
    executionTime: Date.now() - started,
    status,
  })
  const draft = w.sql
  w.result = undefined
  w.selected = undefined
  w.stage = 'editor'
  input.value?.blur()
  void w.operation.run({ ...target.value, database: w.database }, { kind: 'query', sql }, (result) => {
    record('success')
    Object.assign(w, {
      result,
      resultSql: draft,
      executed: sql,
      page: 0,
      frozen: 0,
      scroll: 0,
      left: 0,
    })
    w.stage = 'results'
  }, () => record('error'))
}
function dismiss() {
  metadata.cancel(false)
  menu.value = undefined
  if (catalog.value && props.split)
    loadCatalog()
}
function loadCatalog() {
  const w = tree.value
  metadata.cancel(false)
  if (!catalog.value || props.hidden || menu.value)
    return
  if (items.value) {
    void nextTick(() => {
      if (catalogList.value)
        catalogList.value.scrollTop = w.scroll
    })
    return
  }
  const { schema, table } = w
  const group = databaseState(props.session, w.database)
  void metadata.run(
    { ...target.value, database: w.database },
    !schema
      ? { kind: 'schemas' }
      : table
        ? { kind: 'columns', schema, table }
        : { kind: 'tables', schema },
    (result) => {
      w[level.value] = result
      if (schema) {
        const names = result.rows.flatMap(([name]) => name
          ? [name]
          : [])
        if (table) {
          group.columns = names
        }
        else {
          group.tables = names
          group.columns = []
        }
      }
    },
  )
}
function browse(schema?: string, table?: string) {
  Object.assign(tree.value, {
    schema,
    table,
    filter: '',
    columns: undefined,
    tables: schema === tree.value.schema
      ? tree.value.tables
      : undefined,
    tablesOpen: true,
    scroll: 0,
  })
  if (catalogList.value)
    catalogList.value.scrollTop = 0
  loadCatalog()
}
function toggleCatalog() {
  if (props.split)
    tree.value.expanded = !tree.value.expanded
  else
    browsing.value = !browsing.value
  loadCatalog()
}
function refresh() {
  tree.value[level.value] = undefined
  loadCatalog()
}
function databases() {
  metadata.cancel(false)
  databaseList.value = undefined
  menu.value = 'databases'
  void metadata.run({ ...target.value, database: tree.value.database }, { kind: 'databases' }, (result) => {
    databaseList.value = result
  })
}
function switchDatabase(database: string) {
  if (metadata.busy.value)
    return
  void metadata.run({ ...target.value, database }, { kind: 'probe' }, () => {
    if (tree.value.database !== database) {
      Object.assign(tree.value, {
        database,
        schema: undefined,
        table: undefined,
        schemas: undefined,
        tables: undefined,
        columns: undefined,
        tablesOpen: true,
        filter: '',
        scroll: 0,
      })
      if (catalogList.value)
        catalogList.value.scrollTop = 0
    }
    dismiss()
  })
}
function back() {
  if (tabs.value?.dismiss())
    return true
  if (selection.value && results.value) {
    results.value.close()
    return true
  }
  if (menu.value) {
    dismiss()
    return true
  }
  if (input.value?.dismiss())
    return true
  if (catalog.value && !props.split) {
    if (tree.value.table)
      browse(tree.value.schema)
    else if (tree.value.schema)
      browse()
    else toggleCatalog()
    return true
  }
  if (busy.value) {
    cancel()
    return true
  }
  if (showResults.value && !props.split) {
    state.value.stage = 'editor'
    return true
  }
  return false
}
defineExpose({ back })
function identifier(name: string) {
  return quote(target.value.engine, name)
}
function keydown(e: KeyboardEvent) {
  if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.defaultPrevented || document.querySelector('dialog[open]'))
    return
  switch (e.key.toLowerCase()) {
    case 't':
      addTab(props.session)
      break
    case 'w':
      tabs.value?.close()
      break
    case 'pagedown':
      tabs.value?.cycle(1)
      break
    case 'pageup':
      tabs.value?.cycle(-1)
      break
    default: return
  }
  e.preventDefault()
  e.stopPropagation()
}
watch(state, () => {
  if (!props.split && catalog.value)
    toggleCatalog()
})
watch(() => props.hidden, (hidden) => {
  if (hidden)
    metadata.cancel(false)
  else if (catalog.value)
    loadCatalog()
})
watch(
  () => [state.value, state.value?.sql] as const,
  ([current], [prior]) => {
    if (current && current === prior)
      current.operation.error.value = undefined
  },
)
watch(() => props.split, () => {
  browsing.value = false
  if (!menu.value)
    loadCatalog()
})
if (catalog.value)
  loadCatalog()
</script>

<template>
  <div class="query-header" :class="{ empty: !state }" @keydown.capture="keydown">
    <div v-if="split || !state" class="database-tools" :class="{ expanded: catalog && split }">
      <Button variant="ghost" :aria-label="m.catalog" :aria-pressed="catalog" @click="toggleCatalog">
        <Columns2 />
      </Button>
      <Button variant="ghost" class="database grow" :aria-label="$t('pages.queries.selectDatabase')" :title="tree.database" @click="databases">
        <Database /><span>{{ tree.database }}</span>
      </Button>
      <Button v-if="catalog && split" variant="ghost" :aria-label="$t('common.buttons.refresh')" @click="refresh">
        <RefreshCw />
      </Button>
    </div>
    <QueryTabs v-if="state" ref="tabs" :session="session" :compact="compact" />
  </div>
  <div class="fill workspace" :class="{ split }" @keydown.capture="keydown">
    <component
      :is="split ? 'aside' : Sheet"
      v-if="catalog"
      class="catalog column"
      :title="m.catalog"
      full
      @dismiss="toggleCatalog"
    >
      <div ref="catalogList" class="scroll inset" @scroll="tree.scroll = catalogList?.scrollTop ?? 0">
        <div class="line py-2">
          <Input v-model="tree.filter" type="search" :aria-label="m.find" :placeholder="m.find" />
          <Button v-if="!split" variant="ghost" :aria-label="$t('common.buttons.refresh')" @click="refresh">
            <RefreshCw />
          </Button>
        </div>
        <TreeGroup
          v-for="[schema] in schemas" :key="schema" :label="schema" icon="i-lucide-folder-open" icon-color="text-sky-400"
          :open="tree.schema === schema" @toggle="browse($event ? schema : undefined)"
        >
          <TreeGroup
            class="ml-3" :label="$t('sidebar.groups.tables')" icon="i-lucide-table-properties" icon-color="text-green-600"
            :count="tables.length" :open="tree.tablesOpen" @toggle="tree.tablesOpen = $event"
          >
            <div v-for="[table] in tables" :key="table" class="ml-3">
              <div class="line">
                <button type="button" class="ui-pressable text-left flex grow items-center" :aria-expanded="tree.table === table" @click="browse(schema, tree.table === table ? undefined : table)">
                  <span class="i-lucide-chevron-right shrink-0" :class="{ 'rotate-90': tree.table === table }" />
                  <span class="i-lucide-table text-green-500 shrink-0" />
                  <span class="truncate">{{ table }}</span>
                </button>
                <Button variant="ghost" size="icon" :aria-label="`${m.insert} ${table}`" :disabled="busy" @click="insert(`${identifier(schema)}.${identifier(table)}`)">
                  <span class="i-lucide-text-cursor-input" />
                </Button>
              </div>
              <div v-if="tree.table === table" class="ml-4">
                <button v-for="[name, kind] in columns" :key="name" class="option ui-pressable" :disabled="busy" @click="insert(identifier(name))">
                  {{ name }}<small>{{ kind }}</small>
                </button>
              </div>
            </div>
          </TreeGroup>
        </TreeGroup>
        <p v-if="metadata.busy.value" role="status">
          {{ m.pending }}
        </p>
        <div v-else-if="metadata.error.value" role="alert">
          {{ m[metadata.error.value] }}<Button variant="outline" @click="loadCatalog">
            {{ $t('common.buttons.retry') }}
          </Button>
        </div>
        <small v-else-if="!rows(level).length">{{ m.empty }}</small>
        <small v-if="items?.truncated">{{ m.limited }}</small>
      </div>
    </component>
    <div v-if="!state" class="welcome fill">
      <h2>{{ $t('pages.queries.noTab') }}</h2>
      <Button @click="addTab(session)">
        <Plus />{{ $t('components.queryTabs.new') }} · {{ tree.database }}
      </Button>
    </div>
    <div v-else class="column fill">
      <section v-show="showEditor" :aria-busy="busy" class="editor column fill" :class="{ paired: showResults }">
        <div class="strip editor-tools">
          <Button v-if="!split" variant="outline" class="database" :aria-label="$t('pages.queries.selectDatabase')" @click="databases">
            <Database /><span>{{ tree.database }}</span>
          </Button>
          <Button v-if="resultVisible && !split" variant="outline" @click="state.stage = 'results'">
            {{ m.results }}
          </Button>
          <Button v-if="!split" variant="ghost" :aria-label="m.catalog" :aria-pressed="catalog" @click="toggleCatalog">
            <Columns2 />{{ m.catalog }}
          </Button>
          <Button variant="ghost" :disabled="busy" :aria-label="m.tools" @click="menu = 'tools'">
            <History />{{ m.tools }}
          </Button>
          <Button
            variant="ghost"
            :disabled="!ready"
            :aria-pressed="saved"
            :aria-label="saved ? m.unpin : m.pin"
            @click="favorite"
          >
            <Star :fill="saved ? 'currentColor' : 'none'" />
          </Button>
          <Button variant="ghost" :aria-label="$t('pages.queries.editor.format')" :disabled="!ready || busy" @pointerdown.prevent @click="input?.format()">
            <CodeXml />{{ $t('components.sqlEditor.format') }}
          </Button>
          <Button variant="ghost" :aria-label="m.suggest" :disabled="busy" @pointerdown.prevent @click="input?.suggest()">
            <ListTree />
          </Button>
          <Button variant="ghost" :aria-label="m.undo" :disabled="busy || !input?.canUndo" @pointerdown.prevent @click="input?.step(false)">
            <Undo2 />
          </Button>
          <Button variant="ghost" :aria-label="m.redo" :disabled="busy || !input?.canRedo" @pointerdown.prevent @click="input?.step(true)">
            <Redo2 />
          </Button>
          <Button variant="ghost" :aria-label="m.find" @click="input?.find()">
            <Search />
          </Button>
        </div>
        <SqlEditor
          :key="state.id" ref="input" :tab="state" :engine="target.engine"
          :tables="db.tables" :columns="db.columns" :busy="busy"
          @focusin="state.stage = 'editor'"
          @run="execute"
          @change="state.sql = $event"
          @select="state.selection = $event"
        />
        <p v-if="error" role="alert" class="hint inset">
          {{ m[error] }}
        </p>
        <div class="line commands">
          <div class="strip grow">
            <button
              v-for="token in tokens"
              :key="token"
              class="ui-pressable"
              :disabled="busy"
              @pointerdown.prevent
              @click="insert(token, true)"
            >
              {{ token }}
            </button>
          </div>
          <Button v-if="busy" variant="outline" @click="cancel()">
            <Square />{{ $t('common.buttons.cancel') }}
          </Button>
          <Button v-else variant="outline" :disabled="!ready" class="positive" :aria-description="state.database" @click="execute">
            <Play />{{ state.selection.trim() ? m.runSelection : m.execute }}
            <span v-if="tree.database !== state.database" class="actual-db" :title="state.database">{{ state.database }}</span>
          </Button>
        </div>
      </section>
      <Results
        v-if="showResults && state.result"
        :key="state.id"
        ref="results"
        :state="state"
        :result="state.result"
        :wide="split"
        @edit="state.stage = 'editor'"
      />
    </div>
  </div>
  <Sheet v-if="menu === 'tools'" :title="m.tools" @dismiss="dismiss">
    <div class="scroll pad">
      <small>{{ m.unsafeSql }}</small>
      <section
        v-for="(entries, key) in { templates, history: recent, saved: db.favorites }"
        :key="key"
      >
        <h3 class="line">
          <BookOpen />{{ m[key] }}
        </h3>
        <small v-if="!entries.length">{{ m.empty }}</small>
        <button
          v-for="sql in entries"
          :key="sql"
          class="option ui-pressable"
          @click="fill(sql, key === 'templates')"
        >
          {{ sql }}
        </button>
      </section>
      <small>{{ m.local }}</small>
    </div>
  </Sheet>
  <Sheet
    v-else-if="menu === 'databases'"
    :title="$t('components.serverForm.labels.database')"
    @dismiss="dismiss"
  >
    <div class="scroll pad">
      <p v-if="metadata.busy.value" role="status">
        {{ m.pending }}
      </p>
      <p v-if="metadata.error.value" role="alert">
        {{ m[metadata.error.value] }}
      </p>
      <button
        v-for="([name], i) in databaseList?.rows"
        :key="i"
        class="option ui-pressable"
        :disabled="metadata.busy.value || !name"
        :aria-pressed="name === tree.database"
        @click="name && switchDatabase(name)"
      >
        {{ name }}
      </button>
      <small v-if="databaseList?.truncated">{{ m.limited }}</small>
    </div>
  </Sheet>
</template>
