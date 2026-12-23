import type { EditorConfig } from '@/store/appStore'

export const editorRanges = {
  fontSize: [8, 32],
  tabSize: [1, 8],
  indentWidth: [1, 8],
  lineWidth: [40, 200],
} as const

export function validEditorNumber(key: keyof typeof editorRanges, value: unknown): value is number {
  const [min, max] = editorRanges[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function readEditorPreferences(config: Record<string, unknown>): Partial<EditorConfig> {
  const options: Partial<EditorConfig> = {}
  for (const key of Object.keys(editorRanges) as (keyof typeof editorRanges)[]) {
    const value = config[key]
    if (validEditorNumber(key, value))
      options[key] = value
  }
  for (const key of ['wordWrap', 'showLineNumbers'] as const) {
    if (typeof config[key] === 'boolean')
      options[key] = config[key]
  }
  return options
}
