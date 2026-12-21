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
import { groups } from '@/components/sidebar/schemaGroups'
import TreeGroup from '@/components/sidebar/TreeGroup.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useHistoryStore } from '@/store/historyStore'
import { labels as m } from './messages'
import MobileObjectGroup from './MobileObjectGroup.vue'
import QueryTabs from './QueryTabs.vue'
import Results from './Results.vue'
import { activeTab, addTab, databaseState, openQuery } from './session'
import Sheet from './Sheet.vue'
import { useOperation } from './sql'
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
const schemas = computed(() => filterItems(
  tree.value.schemas?.rows.flatMap(([name]) => name
    ? [name]
    : []) ?? [],
  tree.value.schema ? undefined : tree.value.filter,
  name => name,
))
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
  if (w.schemas) {
    void nextTick(() => {
      if (catalogList.value)
        catalogList.value.scrollTop = w.scroll
    })
    return
  }
  void metadata.run({ ...target.value, database: w.database }, { kind: 'schemas' }, (result) => {
    w.schemas = result
    if (w.schema && !result.rows.some(([name]) => name === w.schema))
      browse()
  })
}
function browse(schema?: string) {
  Object.assign(tree.value, {
    schema,
    relation: undefined,
    filter: '',
    columns: undefined,
    objects: {},
    openGroups: {},
  })
  const db = databaseState(props.session, tree.value.database)
  db.tables = []
  db.columns = []
}
function toggleCatalog() {
  if (props.split)
    tree.value.expanded = !tree.value.expanded
  else
    browsing.value = !browsing.value
  loadCatalog()
}
function refresh() {
  tree.value.schemas = undefined
  tree.value.objects = {}
  tree.value.columns = undefined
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
        relation: undefined,
        schemas: undefined,
        objects: {},
        columns: undefined,
        openGroups: {},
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
    if (tree.value.relation)
      tree.value.relation = undefined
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
          v-for="schema in schemas" :key="schema" :label="schema" icon="i-lucide-folder-open" icon-color="text-sky-400"
          :open="tree.schema === schema" @toggle="browse($event ? schema : undefined)"
        >
          <MobileObjectGroup
            v-for="group in groups" :key="group.name"
            :session="session" :group="group" :schema="schema"
            :busy="busy" :paused="hidden || !!menu"
            @insert="insert"
          />
        </TreeGroup>
        <p v-if="metadata.busy.value" role="status">
          {{ m.pending }}
        </p>
        <div v-else-if="metadata.error.value" role="alert">
          {{ m[metadata.error.value] }}<Button variant="outline" @click="loadCatalog">
            {{ $t('common.buttons.retry') }}
          </Button>
        </div>
        <small v-else-if="!schemas.length">{{ m.empty }}</small>
        <small v-if="tree.schemas?.truncated">{{ m.limited }}</small>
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
