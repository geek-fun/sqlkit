import type { Ref } from 'vue'
import type { CompletionContextInput, SQLDialect } from './sqlCompletion/types'
import type { SqlStatement, StatementToExecute } from './useSqlStatements'
import * as monaco from 'monaco-editor/editor/editor.api'

import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import { onBeforeUnmount, watch } from 'vue'
import { isMobile } from '@/mobile/platform'
import { bindTouchEditor } from '@/mobile/touchEditor'
import { ThemeType, useAppStore } from '@/store/appStore'
import { applyEditorTheme } from './editorTheme'
import { hasGrammar } from './sqlCompletion/dialects'
import { getCompletionProvider } from './sqlCompletion/provider'
import {
  getSqlGutterDecorations,
  getStatementAtLine,
  getStatementToExecute,
  MOUSE_TARGET_GUTTER_LINE_DECORATIONS,
  parseSqlStatements,
  SQL_EXECUTE_GUTTER_CLASS,
} from './useSqlStatements'

// The standalone API needs editor widgets and commands registered explicitly.
import 'monaco-editor/editor/contrib/placeholderText/browser/placeholderText.contribution.js'
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js'
import 'monaco-editor/editor/contrib/comment/browser/comment.js'
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js'
import 'monaco-editor/editor/contrib/find/browser/findController.js'

// Import only SQL-related grammars instead of all Monaco languages
// (Typescript/CSS/HTML/JSON workers alone add ~8MB to the bundle).
import 'monaco-editor/languages/definitions/sql/register.js'
import 'monaco-editor/languages/definitions/mysql/register.js'
import 'monaco-editor/languages/definitions/pgsql/register.js'

export type { ExecuteSource, StatementToExecute } from './useSqlStatements'
export type { SQLDialect }

// Configure Monaco Editor workers for Vite
globalThis.MonacoEnvironment = {
  getWorker(_: unknown, _label: string) {
    return new EditorWorker()
  },
}

export type MonacoEditorOptions = {
  language?: SQLDialect
  isCql?: () => boolean
  readOnly?: boolean
  placeholder?: string
  minimap?: boolean
  fontSize?: number
  tabSize?: number
  showLineNumbers?: boolean
  wordWrap?: boolean
}

/** Match the app's native 5px scrollbars (see assets/index.css). */
const SCROLLBAR_SIZE = 5

type ExecuteGutterCallback = (lineNumber: number) => void
type ExecuteQueryCallback = (result: StatementToExecute) => void
type StatementNotFoundCallback = () => void

export type EditorCallbacks = {
  onExecuteQuery: ExecuteQueryCallback
  onStatementNotFound: StatementNotFoundCallback
  onExplainStatement?: ExecuteQueryCallback
  onGutterExecute?: ExecuteGutterCallback
  onGutterContextMenu?: (lineNumber: number, x: number, y: number) => void
  onSave?: (query: string) => void
  onFormat?: () => void
}

export function useMonacoEditor(containerRef: Ref<HTMLElement | null>, initialValue: Ref<string>, options: MonacoEditorOptions = {}) {
  let editor: monaco.editor.IStandaloneCodeEditor | null = null
  let gutterDecorations: monaco.editor.IEditorDecorationsCollection | null = null
  let parsedStatements: SqlStatement[] = []
  let registeredCallbacks: EditorCallbacks | null = null
  let refreshDebounceTimer: ReturnType<typeof setTimeout> | null = null
  const appStore = useAppStore()

  /** Monaco ships grammars only for sql/mysql/pgsql; other dialect ids use the generic sql grammar. Completion still resolves the real dialect profile per-editor. */
  const resolveEditorLanguage = (id: SQLDialect): SQLDialect => hasGrammar(id)
    ? id
    : 'sql'

  const refreshGutterDecorations = () => {
    if (refreshDebounceTimer !== null)
      clearTimeout(refreshDebounceTimer)
    refreshDebounceTimer = setTimeout(() => {
      refreshDebounceTimer = null
      if (!editor)
        return
      const model = editor.getModel()
      if (!model)
        return
      parsedStatements = parseSqlStatements(model.getValue(), options.isCql?.())
      const decorations = getSqlGutterDecorations(parsedStatements)
      if (gutterDecorations) {
        gutterDecorations.set(decorations)
      }
      else {
        gutterDecorations = editor.createDecorationsCollection(decorations)
      }
    }, 150)
  }

  watch(() => options.isCql?.(), refreshGutterDecorations)

  const statementsForExecution = () => editor && (refreshDebounceTimer !== null || options.isCql?.())
    ? parseSqlStatements(editor.getValue(), options.isCql?.())
    : parsedStatements

  const executeAtLine = (lineNumber: number) => {
    if (!editor || !registeredCallbacks)
      return
    const stmt = getStatementAtLine(statementsForExecution(), lineNumber)
    if (stmt) {
      registeredCallbacks.onExecuteQuery({ sql: stmt.statement, source: 'statement', found: true })
    }
    else {
      registeredCallbacks.onStatementNotFound()
    }
  }

  const runCurrent = () => {
    if (!editor || !registeredCallbacks)
      return
    const result = getStatementToExecute(editor, statementsForExecution())
    if (result.found)
      registeredCallbacks.onExecuteQuery(result)
    else
      registeredCallbacks.onStatementNotFound()
  }

  const initEditor = (callbacks: EditorCallbacks) => {
    registeredCallbacks = callbacks
    if (!containerRef.value)
      return

    getCompletionProvider(monaco).register()

    editor = monaco.editor.create(containerRef.value, {
      value: initialValue.value,
      placeholder: options.placeholder,
      language: resolveEditorLanguage(options.language || 'sql'),
      theme: applyEditorTheme(monaco, appStore.uiThemeType === ThemeType.DARK),
      automaticLayout: true,
      readOnly: options.readOnly || false,
      minimap: { enabled: !isMobile && options.minimap !== false },
      fontSize: options.fontSize || 14,
      tabSize: options.tabSize || 2,
      lineNumbers: options.showLineNumbers === false
        ? 'off'
        : 'on',
      wordWrap: options.wordWrap === false
        ? 'off'
        : 'on',
      roundedSelection: false,
      contextmenu: true,
      formatOnPaste: true,
      formatOnType: true,
      wordBasedSuggestions: 'off',
      suggest: { showKeywords: true, showSnippets: true },
      scrollbar: {
        verticalScrollbarSize: SCROLLBAR_SIZE,
        horizontalScrollbarSize: SCROLLBAR_SIZE,
        verticalSliderSize: SCROLLBAR_SIZE,
        horizontalSliderSize: SCROLLBAR_SIZE,
        useShadows: false,
      },
    })

    refreshGutterDecorations()

    editor.onDidChangeModelContent(() => {
      refreshGutterDecorations()
    })

    editor.onMouseDown(({ event, target }) => {
      if (
        event.leftButton
        && target.type === MOUSE_TARGET_GUTTER_LINE_DECORATIONS
        && target.element?.classList
        && Array.from(target.element.classList).includes(SQL_EXECUTE_GUTTER_CLASS)
        && target.position
      ) {
        executeAtLine(target.position.lineNumber)
      }
    })

    editor.onContextMenu(({ event, target }) => {
      if (
        target.type === MOUSE_TARGET_GUTTER_LINE_DECORATIONS
        && target.element?.classList
        && Array.from(target.element.classList).includes(SQL_EXECUTE_GUTTER_CLASS)
        && target.position
        && callbacks.onGutterContextMenu
      ) {
        event.preventDefault()
        event.stopPropagation()
        callbacks.onGutterContextMenu(target.position.lineNumber, event.posx, event.posy)
      }
    })

    // Monaco scopes actions to the owning editor. Global keybindings can run a
    // cached tab's statement against the connection of the visible tab.
    const owner = editor
    const bindShortcut = (id: string, label: string, key: number, run: () => void) => {
      const action = owner.addAction({
        id: `sqlkit.${id}`,
        label,
        keybindings: [key],
        run,
      })
      owner.onDidDispose(() => action.dispose())
    }

    bindShortcut('execute', 'Execute SQL', monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, runCurrent)
    if (options.readOnly)
      bindTouchEditor(editor, undefined, true)
    else
      bindTouchEditor(editor, { gutterClass: SQL_EXECUTE_GUTTER_CLASS, runLine: executeAtLine, runCurrent })

    // Explain the statement at the cursor, mirroring Cmd+Enter semantics. The
    // command consumes F6 (stopPropagation), so the page-level fallback that
    // explains the whole content only fires when the editor is not focused.
    bindShortcut('explain', 'Explain SQL', monaco.KeyCode.F6, () => {
      if (!editor)
        return
      callbacks.onExplainStatement?.(getStatementToExecute(editor, statementsForExecution()))
    })

    bindShortcut('save', 'Save SQL', monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      callbacks.onSave?.(editor?.getValue() ?? '')
    })

    bindShortcut('comment', 'Toggle Line Comment', monaco.KeyMod.CtrlCmd | monaco.KeyCode.Slash, () => {
      editor?.trigger('keyboard', 'editor.action.commentLine', {})
    })

    if (callbacks.onFormat) {
      bindShortcut('format', 'Format SQL', monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => {
        callbacks.onFormat?.()
      })
    }

    bindShortcut('suggest', 'Trigger Suggest', monaco.KeyMod.CtrlCmd | monaco.KeyCode.Space, () => {
      editor?.trigger('keyboard', 'editor.action.triggerSuggest', {})
    })

    return editor
  }

  const getValue = (): string => {
    return editor?.getValue() || ''
  }

  const setValue = (value: string) => {
    editor?.setValue(value)
  }

  const updateOptions = (newOpts: Partial<MonacoEditorOptions>) => {
    if (!editor)
      return
    editor.updateOptions({
      ...(newOpts.showLineNumbers !== undefined && {
        lineNumbers: newOpts.showLineNumbers ? 'on' : 'off',
      }),
      ...(newOpts.placeholder !== undefined && { placeholder: newOpts.placeholder }),
      ...(newOpts.fontSize !== undefined && { fontSize: newOpts.fontSize }),
      ...(newOpts.tabSize !== undefined && { tabSize: newOpts.tabSize }),
      ...(newOpts.minimap !== undefined && {
        minimap: { enabled: !isMobile && newOpts.minimap },
      }),
      ...(newOpts.wordWrap !== undefined && {
        wordWrap: newOpts.wordWrap ? 'on' : 'off',
      }),
    })
  }

  const updateTheme = (dark: boolean) => {
    applyEditorTheme(monaco, dark)
  }

  const updateLanguage = (id: SQLDialect) => {
    if (editor) {
      const model = editor.getModel()
      if (model) {
        monaco.editor.setModelLanguage(model, resolveEditorLanguage(id))
      }
    }
  }

  const setCompletionContext = (ctx: CompletionContextInput) => {
    if (!editor)
      return
    getCompletionProvider(monaco).setContext(editor.getModel(), ctx)
  }

  const dispose = () => {
    if (refreshDebounceTimer !== null)
      clearTimeout(refreshDebounceTimer)
    gutterDecorations?.clear()
    const model = editor?.getModel()
    if (model) {
      getCompletionProvider(monaco).clearModel(model)
    }
    editor?.dispose()
  }

  onBeforeUnmount(() => {
    dispose()
  })

  return {
    initEditor,
    getValue,
    setValue,
    updateTheme,
    updateOptions,
    updateLanguage,
    setCompletionContext,
    dispose,
    executeAtLine,
    executeSelection: () => {
      const selection = editor?.getSelection()
      if (!selection || selection.isEmpty())
        return false
      runCurrent()
      return true
    },
    getStatementTextAtLine: (lineNumber: number): string | null => {
      const stmt = getStatementAtLine(statementsForExecution(), lineNumber)
      return stmt?.statement ?? null
    },
  }
}
