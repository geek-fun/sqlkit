/** @jest-environment jsdom */
import type { MonacoEditorOptions } from '@/composables/useMonacoEditor'
import * as monaco from 'monaco-editor/editor/editor.api'
import { createApp, ref } from 'vue'
import { useMonacoEditor } from '@/composables/useMonacoEditor'
import { MOUSE_TARGET_GUTTER_LINE_DECORATIONS, SQL_EXECUTE_GUTTER_CLASS } from '@/composables/useSqlStatements'
import { bindTouchEditor } from '@/mobile/touchEditor'

const mockCompletion = {
  register: jest.fn(),
  clearModel: jest.fn(),
  setContext: jest.fn(),
}

jest.mock('monaco-editor/editor/editor.api', () => ({
  editor: {
    create: jest.fn(),
    setModelLanguage: jest.fn(),
  },
  KeyMod: { CtrlCmd: 256, Alt: 512, Shift: 1024 },
  KeyCode: {
    Enter: 1,
    F6: 2,
    KeyS: 3,
    Slash: 4,
    KeyF: 5,
    Space: 6,
  },
}), { virtual: true })
jest.mock('monaco-editor/editor/editor.worker?worker', () => jest.fn(), { virtual: true })
jest.mock('monaco-editor/editor/contrib/placeholderText/browser/placeholderText.contribution.js', () => ({}), { virtual: true })
jest.mock('monaco-editor/editor/contrib/suggest/browser/suggestController.js', () => ({}), { virtual: true })
jest.mock('monaco-editor/editor/contrib/comment/browser/comment.js', () => ({}), { virtual: true })
jest.mock('monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js', () => ({}), { virtual: true })
jest.mock('monaco-editor/editor/contrib/find/browser/findController.js', () => ({}), { virtual: true })
jest.mock('monaco-editor/languages/definitions/sql/register.js', () => ({}), { virtual: true })
jest.mock('monaco-editor/languages/definitions/mysql/register.js', () => ({}), { virtual: true })
jest.mock('monaco-editor/languages/definitions/pgsql/register.js', () => ({}), { virtual: true })
jest.mock('@/store/appStore', () => ({
  useAppStore: () => ({}),
  ThemeType: { DARK: 'dark' },
}))
jest.mock('@/composables/editorTheme', () => ({
  applyEditorTheme: () => 'theme',
}))
jest.mock('@/composables/sqlCompletion/provider', () => ({
  getCompletionProvider: () => mockCompletion,
}))
jest.mock('@/mobile/touchEditor', () => ({
  bindTouchEditor: jest.fn(),
}))

const unmount = new Set<() => void>()
beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers()
})
afterEach(() => {
  unmount.forEach(close => close())
  unmount.clear()
  jest.useRealTimers()
})

const mountEditor = (options: MonacoEditorOptions = {}) => {
  const sql = ref('SELECT 1;\nSELECT 2;')
  const commands = new Map<number, () => void>()
  const disposers = new Set<() => void>()
  const decorations = {
    clear: jest.fn(),
    set: jest.fn(),
  }
  const model = {
    getValue: () => sql.value,
    getValueInRange: jest.fn(() => ''),
  }
  const editor = {
    getModel: jest.fn((): typeof model | null => model),
    getValue: model.getValue,
    setValue: (value: string) => {
      sql.value = value
      editor.onDidChangeModelContent.mock.calls[0][0]()
    },
    getPosition: () => ({ lineNumber: 2, column: 1 }),
    getSelection: jest.fn(() => ({
      isEmpty: (): boolean => true,
    })),
    onDidChangeModelContent: jest.fn(),
    onMouseDown: jest.fn(),
    onContextMenu: jest.fn(),
    addAction: ({ keybindings, run }: { keybindings: number[], run: () => void }) => {
      keybindings.forEach(key => commands.set(key, run))
      return {
        dispose: () => keybindings.forEach(key => commands.delete(key)),
      }
    },
    onDidDispose: (fn: () => void) => disposers.add(fn),
    createDecorationsCollection: jest.fn(() => decorations),
    dispose: jest.fn(() => disposers.forEach(fn => fn())),
    updateOptions: jest.fn(),
    trigger: jest.fn(),
  }
  jest.mocked(monaco.editor.create).mockReturnValue(editor as unknown as monaco.editor.IStandaloneCodeEditor)
  const callbacks = {
    onExecuteQuery: jest.fn(),
    onStatementNotFound: jest.fn(),
    onExplainStatement: jest.fn(),
    onGutterContextMenu: jest.fn(),
    onSave: jest.fn(),
    onFormat: jest.fn(),
  }
  let api!: ReturnType<typeof useMonacoEditor>
  const app = createApp({
    setup() {
      api = useMonacoEditor(ref(document.createElement('div')), sql, options)
      api.initEditor(callbacks)
      return () => null
    },
  })
  app.mount(document.createElement('div'))
  const close = () => {
    app.unmount()
    unmount.delete(close)
  }
  unmount.add(close)
  const touch = jest.mocked(bindTouchEditor).mock.lastCall?.[1]
  return {
    api,
    editor,
    model,
    touch,
    commands,
    decorations,
    callbacks,
    close,
  }
}

it('runs fresh SQL from touch, desktop and gutter even before decorations catch up', () => {
  const { api, touch, commands, callbacks, decorations } = mountEditor()
  jest.advanceTimersByTime(150)
  api.setValue('SELECT 10;\nSELECT 20;')
  touch!.runLine(1)
  touch!.runCurrent()
  commands.get(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter)!()
  expect(callbacks.onExecuteQuery.mock.calls.map(([result]) => result.sql)).toEqual(['SELECT 10', 'SELECT 20', 'SELECT 20'])
  expect(decorations.set).not.toHaveBeenCalled()
  api.setValue('SELECT 30;')
  touch!.runLine(2)
  touch!.runCurrent()
  expect(callbacks.onStatementNotFound).toHaveBeenCalledTimes(2)
  expect(callbacks.onExecuteQuery).toHaveBeenCalledTimes(3)
  jest.advanceTimersByTime(150)
  expect(decorations.set).toHaveBeenCalledTimes(1)
  expect(api.getStatementTextAtLine(1)).toBe('SELECT 30')
  expect(api.getStatementTextAtLine(2)).toBeNull()
})

it('prefers an explicit selection, falls back on whitespace and never runs the entire buffer without a model', () => {
  const { model, editor, touch, commands, callbacks } = mountEditor()
  editor.getSelection.mockReturnValue({
    isEmpty: () => false,
  })
  model.getValueInRange.mockReturnValue(' SELECT 91  ')
  touch!.runCurrent()
  commands.get(monaco.KeyCode.F6)!()
  const expected = { sql: 'SELECT 91', found: true, source: 'selection' }
  expect(callbacks.onExecuteQuery).toHaveBeenCalledWith(expected)
  expect(callbacks.onExplainStatement).toHaveBeenCalledWith(expected)
  model.getValueInRange.mockReturnValue('  \n')
  touch!.runCurrent()
  expect(callbacks.onExecuteQuery).toHaveBeenLastCalledWith({ sql: 'SELECT 2', found: true, source: 'statement' })
  editor.getModel.mockReturnValue(null)
  touch!.runCurrent()
  expect(callbacks.onStatementNotFound).toHaveBeenCalledTimes(1)
  expect(callbacks.onExecuteQuery).toHaveBeenCalledTimes(2)
})

it('keeps mouse and touch marker execution equivalent without treating the context menu as a run', () => {
  const { editor, touch, callbacks } = mountEditor()
  const event = {
    leftButton: true,
    preventDefault: jest.fn(),
    stopPropagation: jest.fn(),
    posx: 12,
    posy: 30,
  }
  const target = {
    type: MOUSE_TARGET_GUTTER_LINE_DECORATIONS,
    position: { lineNumber: 1 },
    element: document.createElement('div'),
  }
  const click = editor.onMouseDown.mock.calls[0][0]
  click({ event, target })
  expect(callbacks.onExecuteQuery).not.toHaveBeenCalled()
  expect(touch!.gutterClass).toBe(SQL_EXECUTE_GUTTER_CLASS)
  target.element.classList.add(touch!.gutterClass)
  editor.onContextMenu.mock.calls[0][0]({ event, target })
  expect(callbacks.onGutterContextMenu).toHaveBeenCalledWith(1, 12, 30)
  expect(callbacks.onExecuteQuery).not.toHaveBeenCalled()
  click({ event, target })
  touch!.runLine(1)
  const result = { sql: 'SELECT 1', found: true, source: 'statement' }
  expect(callbacks.onExecuteQuery.mock.calls).toEqual([
    [result],
    [result],
  ])
})

it('keeps commands and completion contexts isolated between editors and cancels pending work on close', () => {
  const first = mountEditor({ language: 'mysql' })
  const second = mountEditor({ language: 'sqlite' })
  jest.advanceTimersByTime(150)
  first.api.setValue('SELECT 11;')
  second.api.setValue('SELECT 99;')
  first.api.setCompletionContext({ database: 'catalog' })
  expect(mockCompletion.setContext).toHaveBeenCalledWith(first.model, { database: 'catalog' })
  first.close()
  expect(mockCompletion.clearModel).toHaveBeenCalledWith(first.model)
  expect(first.editor.dispose).toHaveBeenCalledTimes(1)
  expect(first.commands.size).toBe(0)
  expect(second.commands.has(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter)).toBe(true)
  expect(first.decorations.clear).toHaveBeenCalledTimes(1)
  jest.advanceTimersByTime(150)
  expect(first.decorations.set).not.toHaveBeenCalled()
  second.touch!.runLine(1)
  expect(second.callbacks.onExecuteQuery).toHaveBeenCalledWith({ sql: 'SELECT 99', found: true, source: 'statement' })
  expect(first.callbacks.onExecuteQuery).not.toHaveBeenCalled()
})

it('routes toolbar selections to the same statement logic without executing a whole script on whitespace', () => {
  const { api, model, editor, callbacks } = mountEditor()
  expect(api.executeSelection()).toBe(false)
  editor.getSelection.mockReturnValue({
    isEmpty: () => false,
  })
  model.getValueInRange.mockReturnValue('  ')
  expect(api.executeSelection()).toBe(true)
  expect(callbacks.onExecuteQuery).toHaveBeenLastCalledWith({ sql: 'SELECT 2', found: true, source: 'statement' })
  model.getValueInRange.mockReturnValue('SELECT 8')
  expect(api.executeSelection()).toBe(true)
  expect(callbacks.onExecuteQuery).toHaveBeenLastCalledWith({ sql: 'SELECT 8', found: true, source: 'selection' })
})

it('does not attach touch execution handlers to a read-only viewer', () => {
  const { editor, api } = mountEditor({ readOnly: true, showLineNumbers: false, wordWrap: false })
  expect(bindTouchEditor).toHaveBeenCalledWith(expect.anything(), undefined, true)
  expect(monaco.editor.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ readOnly: true, lineNumbers: 'off', wordWrap: 'off' }))
  api.updateLanguage('pgsql')
  expect(monaco.editor.setModelLanguage).toHaveBeenCalledWith(editor.getModel(), 'pgsql')
  api.updateOptions({
    showLineNumbers: true,
    wordWrap: true,
    fontSize: 17,
    tabSize: 4,
    minimap: false,
  })
  expect(editor.updateOptions).toHaveBeenCalledWith({
    lineNumbers: 'on',
    wordWrap: 'on',
    fontSize: 17,
    tabSize: 4,
    minimap: { enabled: false },
  })
})

it('saves the entire edited script and keeps formatting, comments and suggestions separate from execution', () => {
  const { api, editor, model, commands, callbacks } = mountEditor()
  const script = 'SELECT 3;\nSELECT 4;'
  api.setValue(script)
  editor.getSelection.mockReturnValue({
    isEmpty: () => false,
  })
  model.getValueInRange.mockReturnValue('SELECT 4')
  const { KeyMod, KeyCode } = monaco
  commands.get(KeyMod.CtrlCmd | KeyCode.KeyS)!()
  commands.get(KeyMod.Shift | KeyMod.Alt | KeyCode.KeyF)!()
  commands.get(KeyMod.CtrlCmd | KeyCode.Slash)!()
  commands.get(KeyMod.CtrlCmd | KeyCode.Space)!()
  expect(callbacks.onSave).toHaveBeenCalledWith(script)
  expect(callbacks.onFormat).toHaveBeenCalledTimes(1)
  expect(editor.trigger.mock.calls).toEqual([
    ['keyboard', 'editor.action.commentLine', {}],
    ['keyboard', 'editor.action.triggerSuggest', {}],
  ])
  expect(callbacks.onExecuteQuery).not.toHaveBeenCalled()
  expect(callbacks.onExplainStatement).not.toHaveBeenCalled()
})
