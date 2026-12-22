<script setup lang="ts">
import type { CompletionContextInput } from '@/composables/sqlCompletion/types'
import type { MonacoEditorOptions, SQLDialect } from '@/composables/useMonacoEditor'
import type { StatementToExecute } from '@/composables/useSqlStatements'
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ProgressBar } from '@/components/ui/progress'
import { useMonacoEditor } from '@/composables/useMonacoEditor'
import { usePlatform } from '@/composables/usePlatform'
import { getSelectedStatement } from '@/composables/useSqlStatements'
import { ThemeType, useAppStore } from '@/store/appStore'

type Props = {
  modelValue?: string
  dialect?: SQLDialect
  cql?: boolean
  readOnly?: boolean
  minimap?: boolean
  fontSize?: number
  tabSize?: number
  showLineNumbers?: boolean
  wordWrap?: boolean
  height?: string
  placeholder?: string
  isExecuting?: boolean
  formatSql?: (sql: string) => string
  completionContext?: CompletionContextInput
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  dialect: 'sql',
  readOnly: false,
  minimap: true,
  fontSize: 14,
  tabSize: 2,
  showLineNumbers: true,
  wordWrap: true,
  height: '400px',
  placeholder: '',
  isExecuting: false,
  formatSql: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'execute': [details: StatementToExecute]
  'explain': [details: StatementToExecute]
  'statementNotFound': []
  'save': [query: string]
}>()

const editorContainer = ref<HTMLElement | null>(null)
const appStore = useAppStore()
const isDark = computed(() => appStore.uiThemeType === ThemeType.DARK)
const { modifierKey, altKey } = usePlatform()
const { t } = useI18n()

const cmdKey = modifierKey
const formatKey = computed(() => `Shift+${altKey.value}F`)

const defaultPlaceholder = computed(() =>
  `-- Enter your SQL query here\n-- Press ${modifierKey.value}Enter to execute`,
)

const editorValue = ref(props.modelValue || props.placeholder || defaultPlaceholder.value)

const contextMenuVisible = ref(false)
const contextMenuPosition = ref({ x: 0, y: 0 })
const contextMenuLine = ref<number | null>(null)

const isSettingValueFromProp = ref(false)

const editorOptions: MonacoEditorOptions = {
  language: props.dialect,
  isCql: () => props.cql ?? false,
  readOnly: props.readOnly,
  minimap: props.minimap,
  fontSize: props.fontSize,
  tabSize: props.tabSize,
  showLineNumbers: props.showLineNumbers,
  wordWrap: props.wordWrap,
}

const { initEditor, getValue, setValue, updateTheme, updateOptions, updateLanguage, setCompletionContext, executeAtLine, getStatementTextAtLine } = useMonacoEditor(
  editorContainer,
  editorValue,
  editorOptions,
)

let editorInstance: ReturnType<typeof initEditor> | null = null
let savedViewState: ReturnType<NonNullable<ReturnType<typeof initEditor>>['saveViewState']> = null
let isActive = true
let lastSyncedModelValue = props.modelValue
let listenersBound = false
let layoutRafId: number | null = null

const bindDocumentListeners = () => {
  if (!listenersBound) {
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('keydown', handleDocumentKeydown)
    listenersBound = true
  }
}

const unbindDocumentListeners = () => {
  if (listenersBound) {
    document.removeEventListener('click', handleDocumentClick)
    document.removeEventListener('keydown', handleDocumentKeydown)
    listenersBound = false
  }
}

function hideContextMenu() {
  contextMenuVisible.value = false
  contextMenuLine.value = null
}

function handleDocumentClick(event: MouseEvent) {
  if (!contextMenuVisible.value)
    return
  const target = event.target as HTMLElement
  if (!target.closest('.sql-context-menu'))
    hideContextMenu()
}

function handleDocumentKeydown(event: KeyboardEvent) {
  if (contextMenuVisible.value && event.key === 'Escape')
    hideContextMenu()
}

const CONTEXT_MENU_WIDTH = 180
const CONTEXT_MENU_HEIGHT = 130

function clampMenuPosition(x: number, y: number): { x: number, y: number } {
  const vw = window.innerWidth
  const vh = window.innerHeight
  return {
    x: Math.min(x, vw - CONTEXT_MENU_WIDTH),
    y: Math.min(y, vh - CONTEXT_MENU_HEIGHT),
  }
}

onMounted(() => {
  editorInstance = initEditor({
    onExecuteQuery: (result: StatementToExecute) => {
      emit('execute', result)
    },
    onExplainStatement: (result: StatementToExecute) => {
      emit('explain', result)
    },
    onStatementNotFound: () => {
      emit('statementNotFound')
    },
    onSave: (query: string) => {
      emit('save', query)
    },
    onGutterContextMenu: (lineNumber: number, x: number, y: number) => {
      const clamped = clampMenuPosition(x, y)
      contextMenuPosition.value = clamped
      contextMenuLine.value = lineNumber
      contextMenuVisible.value = true
    },
    onFormat: () => handleFormat(),
  })

  if (editorInstance) {
    editorInstance.onDidChangeModelContent(() => {
      if (!isActive || isSettingValueFromProp.value)
        return
      const value = getValue()
      lastSyncedModelValue = value
      emit('update:modelValue', value)
    })
  }

  updateLanguage(props.dialect)
  setCompletionContext(props.completionContext ?? {})

  bindDocumentListeners()
})

onActivated(() => {
  isActive = true
  bindDocumentListeners()
  updateTheme(isDark.value)
  updateLanguage(props.dialect)
  setCompletionContext(props.completionContext ?? {})
  updateOptions({
    showLineNumbers: props.showLineNumbers,
    wordWrap: props.wordWrap,
    fontSize: props.fontSize,
    tabSize: props.tabSize,
    minimap: props.minimap,
  })
  if (props.modelValue !== lastSyncedModelValue) {
    lastSyncedModelValue = props.modelValue
    if (props.modelValue !== getValue()) {
      isSettingValueFromProp.value = true
      setValue(props.modelValue || '')
      isSettingValueFromProp.value = false
    }
  }
  const syncLayoutAndView = () => {
    layoutRafId = null
    if (!isActive || !editorInstance)
      return
    editorInstance.layout()
    if (savedViewState)
      editorInstance.restoreViewState(savedViewState)
  }
  syncLayoutAndView()
  if (layoutRafId !== null)
    cancelAnimationFrame(layoutRafId)
  layoutRafId = requestAnimationFrame(syncLayoutAndView)
})

onDeactivated(() => {
  isActive = false
  if (layoutRafId !== null) {
    cancelAnimationFrame(layoutRafId)
    layoutRafId = null
  }
  savedViewState = editorInstance?.saveViewState() ?? null
  hideContextMenu()
  unbindDocumentListeners()
})

onUnmounted(() => {
  if (layoutRafId !== null) {
    cancelAnimationFrame(layoutRafId)
    layoutRafId = null
  }
  unbindDocumentListeners()
})

watch(() => props.modelValue, (newValue) => {
  if (!isActive)
    return
  lastSyncedModelValue = newValue
  if (newValue !== getValue()) {
    isSettingValueFromProp.value = true
    setValue(newValue || '')
    isSettingValueFromProp.value = false
  }
})

watch(isDark, (dark) => {
  if (isActive)
    updateTheme(dark)
})

watch(() => props.showLineNumbers, val => updateOptions({ showLineNumbers: val }))
watch(() => props.wordWrap, val => updateOptions({ wordWrap: val }))
watch(() => props.fontSize, val => updateOptions({ fontSize: val }))
watch(() => props.tabSize, val => updateOptions({ tabSize: val }))
watch(() => props.minimap, val => updateOptions({ minimap: val }))

watch(() => props.dialect, (val) => {
  if (isActive)
    updateLanguage(val)
}, { immediate: true })

watch(() => props.completionContext, (val) => {
  if (isActive)
    setCompletionContext(val ?? {})
}, { deep: true, immediate: true })

function handleContextMenuExecute() {
  if (contextMenuLine.value === null)
    return
  const line = contextMenuLine.value
  hideContextMenu()
  executeAtLine(line)
}

function handleContextMenuExplain() {
  if (contextMenuLine.value === null)
    return
  const line = contextMenuLine.value
  hideContextMenu()
  const statementText = getStatementTextAtLine(line)
  if (statementText)
    emit('explain', { sql: statementText, source: 'statement', found: true })
}

function handleFormat() {
  if (!editorInstance || !props.formatSql)
    return

  const selection = editorInstance.getSelection()
  const model = editorInstance.getModel()
  if (!model)
    return

  // If there's a non-empty selection, format only the selected text
  if (selection && !selection.isEmpty()) {
    const selectedText = model.getValueInRange(selection)
    const formatted = props.formatSql(selectedText)
    if (formatted !== selectedText) {
      editorInstance.executeEdits('format', [
        {
          range: selection,
          text: formatted,
          forceMoveMarkers: false,
        },
      ])
    }
  }
  else {
    // Format the entire document
    const fullText = getValue()
    const formatted = props.formatSql(fullText)
    if (formatted !== fullText) {
      setValue(formatted)
    }
  }
}

function handleContextMenuFormat() {
  hideContextMenu()
  handleFormat()
}

async function handleContextMenuCopy() {
  if (contextMenuLine.value === null)
    return
  const line = contextMenuLine.value
  hideContextMenu()
  const statementText = getStatementTextAtLine(line)
  if (statementText && navigator.clipboard)
    await navigator.clipboard.writeText(statementText)
}

const getSelection = () => editorInstance
  ? getSelectedStatement(editorInstance)
  : undefined

defineExpose({
  getValue,
  setValue,
  handleFormat,
  getSelection,
})
</script>

<template>
  <div class="sql-editor-wrapper" :style="{ height: props.height }">
    <ProgressBar :visible="props.isExecuting" />
    <div
      ref="editorContainer"
      class="sql-editor-container"
      :style="{ height: '100%', width: '100%' }"
    />
    <div
      v-if="contextMenuVisible"
      class="sql-context-menu"
      :style="{ top: `${contextMenuPosition.y}px`, left: `${contextMenuPosition.x}px` }"
      @click.stop
    >
      <ul>
        <li @click="handleContextMenuExecute">
          <span>{{ t('components.sqlEditor.execute') }}</span>
          <span class="shortcut">{{ cmdKey }}Enter</span>
        </li>
        <li @click="handleContextMenuExplain">
          <span>{{ t('components.sqlEditor.explain') }}</span>
          <span class="shortcut">F6</span>
        </li>
        <li @click="handleContextMenuFormat">
          <span>{{ t('components.sqlEditor.format') }}</span>
          <span class="shortcut">{{ formatKey }}</span>
        </li>
        <li @click="handleContextMenuCopy">
          <span>{{ t('components.sqlEditor.copy') }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.sql-editor-wrapper {
  position: relative;
  border: 1px solid hsl(var(--border));
  overflow: hidden;
  background-color: hsl(var(--background));
}

.sql-editor-container {
  position: relative;
}

/* Match the app's thin native scrollbars (assets/index.css). */
:deep(.monaco-scrollable-element > .scrollbar > .slider) {
  border-radius: 3px;
  background: hsl(var(--muted-foreground) / 0.25);
}

:deep(.monaco-scrollable-element > .scrollbar > .slider:hover),
:deep(.monaco-scrollable-element > .scrollbar > .slider.active) {
  background: hsl(var(--muted-foreground) / 0.4);
}

.sql-context-menu {
  position: fixed;
  background-color: hsl(var(--background));
  border: 1px solid hsl(var(--border));
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
  z-index: 10000;
  border-radius: 4px;
  overflow: hidden;
}

.sql-context-menu ul {
  list-style: none;
  margin: 0;
  padding: 4px 0;
  min-width: 160px;
}

.sql-context-menu li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 6px 12px;
  cursor: pointer;
  font-size: var(--font-size-body);
}

.sql-context-menu li .shortcut {
  font-size: var(--font-size-dense);
  opacity: 0.5;
  white-space: nowrap;
}

.sql-context-menu li:hover {
  background: hsl(var(--accent));
}

:deep(.sql-execute-decoration) {
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

:deep(.sql-execute-decoration::before) {
  content: '';
  display: block;
  width: 0;
  height: 0;
  border-style: solid;
  border-width: 6px 0 6px 10px;
  border-color: transparent transparent transparent hsl(var(--primary));
}

:deep(.sql-execute-decoration:hover::before) {
  border-color: transparent transparent transparent hsl(var(--primary) / 0.7);
}
</style>
