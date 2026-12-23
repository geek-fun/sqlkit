import { readEditorPreferences } from '@/common/editorPreferences'

it('restores only valid editor preferences from persisted settings', () => {
  expect(readEditorPreferences({
    tabSize: 0,
    indentWidth: 2,
    lineWidth: 201,
    fontSize: 16,
    showLineNumbers: 'true',
    wordWrap: false,
    showMinimap: true,
    sql: 'SELECT 1',
  })).toEqual({ fontSize: 16, indentWidth: 2, wordWrap: false })
})
