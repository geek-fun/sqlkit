<script setup lang="ts">
import type { Session } from './session'
import type { ResultSet } from './sql'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Database,
  History,
  Play,
  Square,
  Star,
  Table2,
  X,
} from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { labels as m } from './messages'
import Results from './Results.vue'
import { workspace } from './session'
import Sheet from './Sheet.vue'
import { engines, quote, useOperation } from './sql'

const props = defineProps<{
  session: Session
  split: boolean
  hidden: boolean
}>()
const emit = defineEmits<{ back: [], sessions: [] }>()
const target = computed(() => props.session.connection)
const state = computed(() => workspace(props.session))
const input = ref<HTMLTextAreaElement>()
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
const { busy, run, error, cancel } = useOperation()
const metadata = useOperation()
const items = ref<ResultSet>()
const selection = computed(() => state.value.selected !== undefined)
const ready = computed(() => state.value.sql.trim().length > 0)
const saved = computed(() => state.value.favorites.includes(state.value.sql))
const resultVisible = computed(() => !!state.value.result && state.value.resultSql === state.value.sql)
const results = ref<InstanceType<typeof Results>>()
const showResults = computed(() => resultVisible.value && (selection.value || props.split || state.value.stage === 'results'))
const showEditor = computed(() => props.split || !showResults.value)
const catalog = computed(() => state.value.catalog)
function insert(text: string, token = false) {
  const el = input.value
  if (!el || busy.value)
    return
  const { selectionStart: start, selectionEnd: end, value } = el
  const space = token && /^[A-Z*0-9=]/.test(text)
  const prefix = space && start > 0 && !/\s$/.test(value.slice(0, start))
    ? ' '
    : ''
  state.value.stage = 'editor'
  el.setRangeText(prefix + text + (space ? ' ' : ''), start, end, 'end')
  state.value.sql = el.value
  if (!props.split)
    state.value.catalog = false
  void nextTick(() => el.focus())
}
function fill(sql: string, template = false) {
  menu.value = undefined
  state.value.stage = 'editor'
  state.value.sql = sql
  void nextTick(() => {
    const offset = template && sql.includes('  ')
      ? sql.indexOf('  ') + 1
      : sql.length
    input.value?.focus()
    input.value?.setSelectionRange(offset, offset)
  })
}
function favorite() {
  const w = state.value
  w.favorites = saved.value
    ? w.favorites.filter(item => item !== w.sql)
    : [w.sql, ...w.favorites]
}
function execute() {
  if (!ready.value || busy.value || props.hidden)
    return
  const w = state.value
  const sql = w.sql
  w.result = undefined
  w.selected = undefined
  state.value.stage = 'editor'
  input.value?.blur()
  void run(target.value, { kind: 'query', sql }, (result) => {
    w.history = [
      sql,
      ...w.history.filter(item => item !== sql),
    ].slice(0, 30)
    Object.assign(w, {
      result,
      resultSql: sql,
      page: 0,
      frozen: 0,
      scroll: 0,
      left: 0,
    })
    w.stage = 'results'
  })
}
function sessions() {
  stop()
  emit('sessions')
}
function stop() {
  metadata.cancel(false)
  cancel()
}
function dismiss() {
  metadata.cancel(false)
  menu.value = undefined
  if (catalog.value && props.split)
    loadCatalog()
}
function loadCatalog() {
  const w = state.value
  metadata.cancel(false)
  items.value = undefined
  if (!w.catalog || props.hidden || menu.value)
    return
  const { schema, table } = w
  void metadata.run(
    target.value,
    !schema
      ? { kind: 'schemas' }
      : table
        ? { kind: 'columns', schema, table }
        : { kind: 'tables', schema },
    (result) => {
      items.value = result
    },
  )
}
function browse(schema?: string, table?: string) {
  Object.assign(state.value, { schema, table, filter: '' })
  loadCatalog()
}
function toggleCatalog() {
  state.value.catalog = !catalog.value
  state.value.stage = 'editor'
  loadCatalog()
}
function databases() {
  cancel()
  metadata.cancel(false)
  items.value = undefined
  menu.value = 'databases'
  void metadata.run(target.value, { kind: 'databases' }, (result) => {
    items.value = result
  })
}
function switchDatabase(database: string) {
  if (metadata.busy.value)
    return
  void metadata.run({ ...target.value, database }, { kind: 'probe' }, () => {
    target.value.database = database
    error.value = undefined
    dismiss()
    if (!props.split)
      state.value.catalog = false
  })
}
function back() {
  if (selection.value && results.value) {
    results.value.close()
    return true
  }
  if (menu.value) {
    dismiss()
    return true
  }
  if (catalog.value && !props.split) {
    if (state.value.table)
      browse(state.value.schema)
    else if (state.value.schema)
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
const filtered = computed(() =>
  (items.value?.rows ?? []).filter(row =>
    row[0]?.toLowerCase().includes(state.value.filter.toLowerCase()),
  ),
)
function identifier(name: string) {
  return quote(target.value.engine, name)
}
function keydown(e: KeyboardEvent) {
  if (!e.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    execute()
  }
}
watch(
  () => props.hidden,
  (value) => {
    if (value)
      stop()
  },
)
watch(
  () => state.value.sql,
  () => {
    error.value = undefined
  },
)
watch(() => props.split, (wide) => {
  if (!wide && catalog.value && (document.activeElement === input.value || selection.value || showResults.value)) {
    metadata.cancel(false)
    state.value.catalog = false
  }
})
if (catalog.value)
  loadCatalog()
</script>

<template>
  <header class="topline target">
    <Button variant="ghost" :aria-label="m.back" @click="emit('back')">
      <ChevronLeft />
    </Button>
    <button
      class="ui-pressable grow"
      :aria-label="[m.sessions, m[target.environment], target.name, target.database].join(' · ')"
      @click="sessions"
    >
      <strong :class="{ danger: target.environment === 'prod' }">{{ m[target.environment] }} · {{ target.name }}</strong>
      <small>{{ engines[target.engine] }} · {{ m.readonly }}</small>
    </button>
    <Button variant="outline" class="database" @click="databases">
      <Database /><span>{{ target.database }}</span>
    </Button>
  </header>
  <div class="fill workspace" :class="{ split }">
    <component
      :is="split ? 'aside' : Sheet"
      v-if="catalog"
      class="catalog column"
      :title="m.catalog"
      full
      @dismiss="toggleCatalog"
    >
      <div v-if="split || state.schema" class="topline">
        <Button
          v-if="state.schema"
          variant="ghost"
          :aria-label="m.back"
          @click="browse(state.table ? state.schema : undefined)"
        >
          <ChevronLeft />
        </Button>
        <h2>{{ state.table || state.schema || m.catalog }}</h2>
        <Button v-if="split" variant="ghost" :aria-label="m.collapse" @click="toggleCatalog">
          <X />
        </Button>
      </div>
      <div class="scroll inset">
        <input v-model="state.filter" type="search" :aria-label="m.find" :placeholder="m.find">
        <p v-if="metadata.busy.value" role="status">
          {{ m.pending }}
        </p>
        <div v-else-if="metadata.error.value" role="alert">
          {{ m[metadata.error.value]
          }}<Button variant="outline" @click="loadCatalog">
            {{ $t('common.buttons.retry') }}
          </Button>
        </div>
        <small v-else-if="!filtered.length">{{ m.empty }}</small>
        <div v-for="([name, kind], i) in filtered" :key="i" class="line">
          <template v-if="name">
            <button
              v-if="!state.table"
              class="line option ui-pressable grow"
              @click="state.schema ? browse(state.schema, name) : browse(name)"
            >
              <Table2 v-if="state.schema" /><span class="grow">{{ name }}</span><ChevronRight />
            </button>
            <Button
              v-if="state.schema && !state.table"
              variant="outline"
              :aria-label="`${m.insert} ${name}`"
              :disabled="busy"
              @click="insert(`${identifier(state.schema)}.${identifier(name)}`)"
            >
              {{ m.insert }}
            </Button>
            <button
              v-if="state.table"
              class="option ui-pressable"
              :disabled="busy"
              @click="insert(identifier(name))"
            >
              {{ name }}<small>{{ kind }}</small>
            </button>
          </template>
        </div>
        <small v-if="items?.truncated">{{ m.limited }}</small>
      </div>
    </component>
    <div class="column fill">
      <section v-show="showEditor" :aria-busy="busy" class="editor column fill" :class="{ paired: showResults }">
        <div class="strip">
          <Button variant="ghost" :aria-label="m.catalog" :aria-pressed="catalog" @click="toggleCatalog">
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
          <Button v-if="resultVisible && !split" variant="ghost" @click="state.stage = 'results'">
            {{ m.results }}
          </Button>
        </div>
        <textarea
          ref="input"
          v-model="state.sql"
          aria-label="SQL"
          class="fill"
          :readonly="busy"
          spellcheck="false"
          autocapitalize="off"
          autocorrect="off"
          autocomplete="off"
          maxlength="32768"
          placeholder="SELECT * FROM … LIMIT 100"
          @focus="state.stage = 'editor'"
          @keydown="keydown"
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
          <Button v-else variant="outline" :disabled="!ready" class="positive" @click="execute">
            <Play />{{ m.execute }}
          </Button>
        </div>
      </section>
      <Results
        v-if="showResults && state.result"
        :key="target.database"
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
        v-for="(entries, key) in { templates, history: state.history, saved: state.favorites }"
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
        v-for="([name], i) in items?.rows"
        :key="i"
        class="option ui-pressable"
        :disabled="metadata.busy.value || !name"
        :aria-pressed="name === target.database"
        @click="name && switchDatabase(name)"
      >
        {{ name }}
      </button>
      <small v-if="items?.truncated">{{ m.limited }}</small>
    </div>
  </Sheet>
</template>
