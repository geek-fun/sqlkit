<script lang="ts">
import type { QueryTab } from './session'
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, closeCompletion, completionKeymap, startCompletion } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { MySQL, PostgreSQL, sql } from '@codemirror/lang-sql'
import { bracketMatching, HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { findNext, findPrevious, highlightSelectionMatches, search, SearchQuery, setSearchQuery } from '@codemirror/search'
import { Compartment, EditorState, Prec } from '@codemirror/state'
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { ChevronDown, ChevronUp, X } from 'lucide-vue-next'
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatEditorSql } from '@/common/formatSql'
import { Button } from '@/components/ui/button'
import { lang } from '@/lang'
import { useAppStore } from '@/store/appStore'
import { labels as m } from './messages'

// Keep selection and undo history without keeping a WebView DOM tree for every tab.
const snapshots = new WeakMap<QueryTab, { state: EditorState, top: number }>()
const bindings = new Compartment()
const language = new Compartment()
const access = new Compartment()
const preferences = new Compartment()
const syntax = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.operatorKeyword,
      tags.bool,
      tags.null,
    ],
    color: 'hsl(var(--syntax-keyword))',
    fontWeight: '600',
  },
  {
    tag: [
      tags.string,
      tags.special(tags.string),
    ],
    color: 'hsl(var(--syntax-string))',
  },
  {
    tag: [tags.number, tags.typeName],
    color: 'hsl(var(--syntax-number))',
  },
  { tag: tags.comment, color: 'hsl(var(--syntax-comment))', fontStyle: 'italic' },
])
const size = new TextEncoder()
</script>

<script setup lang="ts">
const props = defineProps<{
  tab: QueryTab
  engine: 'mysql' | 'postgresql'
  tables: string[]
  columns: string[]
  busy: boolean
}>()
const emit = defineEmits<{ run: [], change: [sql: string], select: [sql: string] }>()
const app = useAppStore()
function editorOptions() {
  const { fontSize, tabSize, wordWrap, showLineNumbers } = app.editorConfig
  return [
    EditorState.tabSize.of(tabSize),
    indentUnit.of(' '.repeat(tabSize)),
    EditorView.theme({
      '&': { fontSize: `${fontSize}px` },
    }),
    wordWrap
      ? EditorView.lineWrapping
      : [],
    showLineNumbers
      ? lineNumbers()
      : [],
  ]
}
const host = ref<HTMLElement>()
const findInput = ref<HTMLInputElement>()
const finding = ref(false)
const term = ref('')
const message = ref('')
const canUndo = ref(false)
const canRedo = ref(false)
let view: EditorView
function dialect() {
  return sql({
    dialect: props.engine === 'mysql'
      ? MySQL
      : PostgreSQL,
    upperCaseKeywords: true,
    schema: [
      ...props.tables.map(label => ({ label, type: 'class' })),
      ...props.columns.map(label => ({ label, type: 'property' })),
    ],
  })
}
function sync(state: EditorState) {
  const range = state.selection.main
  emit('select', state.sliceDoc(range.from, range.to))
  canUndo.value = undoDepth(state) > 0
  canRedo.value = redoDepth(state) > 0
}
function replace(from: number, to: number, text: string, offset = text.length) {
  if (props.busy)
    return
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + offset },
    annotations: isolateHistory.of('full'),
    scrollIntoView: true,
  })
  view.focus()
}
function insert(text: string, token = false) {
  const { from, to } = view.state.selection.main
  const word = token && /^[A-Z*0-9=]/.test(text)
  const space = word && from > 0 && !/\s/.test(view.state.sliceDoc(from - 1, from))
  replace(from, to, (space ? ' ' : '') + text + (word ? ' ' : ''))
}
function format() {
  const { from, to, empty } = view.state.selection.main
  const result = formatEditorSql(empty
    ? view.state.doc.toString()
    : view.state.sliceDoc(from, to), props.engine, app.editorConfig)
  if (result.error) {
    message.value = lang.global.t('pages.queries.notifications.formatFailed')
    return
  }
  replace(empty ? 0 : from, empty ? view.state.doc.length : to, result.sql)
}
function find() {
  finding.value = true
  term.value = props.tab.selection || term.value
  void nextTick(() => findInput.value?.focus())
}
function match(reverse: boolean) {
  view.dispatch({
    effects: setSearchQuery.of(new SearchQuery({ search: term.value, literal: true })),
  })
  const found = reverse
    ? findPrevious(view)
    : findNext(view)
  message.value = found ? '' : m.value.empty
}
function dismiss() {
  if (closeCompletion(view))
    return true
  if (!finding.value)
    return false
  finding.value = false
  message.value = ''
  view.focus()
  return true
}
function suggest() {
  view.focus()
  startCompletion(view)
}
function step(again: boolean) {
  if (props.busy)
    return
  if (again)
    redo(view)
  else undo(view)
  view.focus()
}
function execute(editor: EditorView) {
  if (editor.composing)
    return false
  emit('run')
  return true
}
function blur() {
  closeCompletion(view)
  view.contentDOM.blur()
  findInput.value?.blur()
}
onMounted(() => {
  const listeners = [
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        emit('change', update.state.doc.toString())
        message.value = ''
      }
      if (update.docChanged || update.selectionSet)
        sync(update.state)
    }),
    EditorState.transactionFilter.of((tr) => {
      if (tr.docChanged && size.encode(tr.newDoc.toString()).length > 32768) {
        message.value = m.value.limit
        return []
      }
      return tr
    }),
    Prec.highest(keymap.of([
      { key: 'Ctrl-Enter', run: execute },
      { key: 'Cmd-Enter', run: execute },
      {
        key: 'Shift-Alt-f',
        run: () => {
          format()
          return true
        },
      },
      {
        key: 'Mod-f',
        run: () => {
          find()
          return true
        },
      },
      { key: 'Escape', run: dismiss },
      { key: 'Tab', run: acceptCompletion },
    ])),
  ]
  const cached = snapshots.get(props.tab)
  const initial = cached && cached.state.doc.toString() === props.tab.sql
    ? cached.state
    : EditorState.create({
        doc: props.tab.sql,
        selection: { anchor: props.tab.sql.length },
        extensions: [
          bindings.of([]),
          language.of([]),
          access.of([]),
          preferences.of([]),
          history(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          highlightSelectionMatches(),
          syntaxHighlighting(syntax),
          search(),
          EditorView.contentAttributes.of({
            'aria-label': 'SQL',
            'autocapitalize': 'off',
            'autocorrect': 'off',
            'spellcheck': 'false',
          }),
          placeholder('SELECT * FROM … LIMIT 100'),
          autocompletion({ maxRenderedOptions: 30, icons: false }),
          keymap.of([
            ...completionKeymap,
            ...closeBracketsKeymap,
            ...historyKeymap,
            indentWithTab,
            ...defaultKeymap,
          ]),
        ],
      })
  const state = initial.update({
    effects: [
      preferences.reconfigure(editorOptions()),
      bindings.reconfigure(listeners),
      language.reconfigure(dialect()),
      access.reconfigure(EditorState.readOnly.of(props.busy)),
    ],
  }).state
  view = new EditorView({ state, parent: host.value })
  view.scrollDOM.scrollTop = cached?.top ?? 0
  sync(state)
})
watch(() => props.tab.sql, (value) => {
  if (value !== view.state.doc.toString())
    replace(0, view.state.doc.length, value)
})
watch(() => props.busy, busy => view.dispatch({
  effects: access.reconfigure(EditorState.readOnly.of(busy)),
}))
watch([
  () => props.tables,
  () => props.columns,
], () => {
  view.dispatch({
    effects: language.reconfigure(dialect()),
  })
})
onBeforeUnmount(() => {
  closeCompletion(view)
  const state = view.state.update({
    effects: [
      bindings.reconfigure([]),
      language.reconfigure([]),
    ],
  }).state
  snapshots.set(props.tab, { state, top: view.scrollDOM.scrollTop })
  view.destroy()
})
defineExpose({
  insert,
  format,
  suggest,
  find,
  step,
  canUndo,
  canRedo,
  dismiss,
  blur,
  focus: () => view.focus(),
  move: (anchor: number) => view.dispatch({
    selection: { anchor },
    scrollIntoView: true,
  }),
})
</script>

<template>
  <div class="sql-source column fill">
    <div v-if="finding" class="line search-row">
      <input ref="findInput" v-model="term" type="search" :aria-label="m.find" :placeholder="m.find" @keydown.enter.prevent="match($event.shiftKey)" @keydown.esc.prevent="dismiss">
      <Button variant="ghost" :aria-label="m.prev" :disabled="!term" @click="match(true)">
        <ChevronUp />
      </Button>
      <Button variant="ghost" :aria-label="m.next" :disabled="!term" @click="match(false)">
        <ChevronDown />
      </Button>
      <Button variant="ghost" :aria-label="$t('common.buttons.close')" @click="dismiss">
        <X />
      </Button>
    </div>
    <div ref="host" class="sql-surface fill" />
    <small v-if="message" role="alert" class="inset">{{ message }}</small>
  </div>
</template>
