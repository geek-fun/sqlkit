import { useDataGridCopy } from '@/composables'

jest.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))
jest.mock('@/composables/useDataStudioChatAgent', () => ({}))
jest.mock('@/composables/useHighlightTheme', () => ({}))
jest.mock('@/composables/useLiquidIndicator', () => ({}))
jest.mock('@/composables/useSqlFormatter', () => ({}))
jest.mock('@tauri-apps/api/event', () => ({
  listen: jest.fn(),
}))
jest.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: jest.fn(),
}))

describe('useDataGridCopy CSV', () => {
  const { buildCsv, csvEscape } = useDataGridCopy()

  it('quotes carriage returns in fields and headers', () => {
    expect(csvEscape('a\rb')).toBe('"a\rb"')
    expect(csvEscape('\r')).toBe('"\r"')
    expect(csvEscape('start\r')).toBe('"start\r"')
    expect(csvEscape('\rend')).toBe('"\rend"')
    expect(buildCsv([
      { 'a\rb': 'x\ry' },
    ], ['a\rb'])).toBe('"a\rb"\n"x\ry"')
  })

  it('preserves existing escaping for line feeds, commas and quotes', () => {
    expect(csvEscape('a\nb')).toBe('"a\nb"')
    expect(csvEscape('a\r\nb')).toBe('"a\r\nb"')
    expect(csvEscape('a,b')).toBe('"a,b"')
    expect(csvEscape('a"b')).toBe('"a""b"')
    expect(csvEscape('a\r"b')).toBe('"a\r""b"')
  })

  it('leaves ordinary text and numeric values unchanged', () => {
    expect(csvEscape('plain text')).toBe('plain text')
    expect(csvEscape('')).toBe('')
    expect(buildCsv(
      [
        {
          text: 'plain',
          low: 999999,
          million: 1000000,
          negative: -1000000000,
          high: 1000000000000,
        },
      ],
      [
        'text',
        'low',
        'million',
        'negative',
        'high',
      ],
    )).toBe('text,low,million,negative,high\nplain,999999,1000000,-1000000000,1000000000000')
  })
})
