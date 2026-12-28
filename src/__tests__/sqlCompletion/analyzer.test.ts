/**
 * @jest-environment node
 */
import { analyzeCompletionContext } from '@/composables/sqlCompletion/analyzer'

describe('analyzeCompletionContext', () => {
  it('(a) detects the word and active table after FROM', () => {
    const text = 'SELECT * FROM users WHERE u'
    const ctx = analyzeCompletionContext(text, text.length)
    expect(ctx.word).toBe('u')
    expect(ctx.activeTable?.table).toBe('users')
    expect(ctx.tableRefs).toEqual([
      { table: 'users' },
    ])
    expect(ctx.inComment).toBe(false)
  })

  it('(b) detects alias-qualified column word', () => {
    const text = 'SELECT u.na FROM users u'
    const ctx = analyzeCompletionContext(text, 'SELECT u.na'.length)
    expect(ctx.word).toBe('na')
    expect(ctx.qualifier).toBe('u.')
    expect(ctx.isAfterDot).toBe(true)
    expect(ctx.activeTable?.table).toBe('users')
    expect(ctx.activeTable?.alias).toBe('u')
  })

  it('(c) handles quoted table names with spaces', () => {
    const text = 'SELECT * FROM "my table" WHERE '
    const ctx = analyzeCompletionContext(text, text.length)
    expect(ctx.activeTable?.table).toBe('my table')
  })

  it('(d) handles schema-qualified table with alias', () => {
    const text = 'SELECT * FROM public.orders o WHERE o.'
    const ctx = analyzeCompletionContext(text, text.length)
    expect(ctx.qualifier).toBe('o.')
    expect(ctx.activeTable?.table).toBe('orders')
    expect(ctx.activeTable?.schema).toBe('public')
  })

  it('(e) ignores FROM inside a line comment', () => {
    const text = '-- FROM foo\nSELECT 1'
    const ctx = analyzeCompletionContext(text, text.length)
    expect(ctx.tableRefs).toEqual([])
    expect(ctx.activeTable).toBeNull()
  })

  it('(f) last JOIN table wins for its own alias', () => {
    const text = 'SELECT * FROM a JOIN b ON a.id=b.id WHERE b.'
    const ctx = analyzeCompletionContext(text, text.length)
    expect(ctx.qualifier).toBe('b.')
    expect(ctx.activeTable?.table).toBe('b')
    expect(ctx.tableRefs.length).toBe(2)
  })

  it('(g) offset inside a block comment yields no table refs', () => {
    const text = 'SELECT * FROM a /* FROM x */'
    const idx = text.indexOf('/* FROM x */') + 5
    const ctx = analyzeCompletionContext(text, idx)
    expect(ctx.inComment).toBe(true)
    expect(ctx.tableRefs).toEqual([])
  })

  it('(h) empty string → empty context, no throw', () => {
    const ctx = analyzeCompletionContext('', 0)
    expect(ctx.word).toBe('')
    expect(ctx.tableRefs).toEqual([])
    expect(ctx.activeTable).toBeNull()
    expect(ctx.inComment).toBe(false)
  })

  it('supports AS-alias and multi-statement document', () => {
    const text = 'SELECT * FROM users AS u;\nSELECT o.id FROM orders o'
    const ctx = analyzeCompletionContext(text, text.length)
    expect(ctx.activeTable?.table).toBe('orders')
    expect(ctx.activeTable?.alias).toBe('o')
  })

  it('word completion on empty word at end of FROM still yields the table ref', () => {
    const text = 'SELECT * FROM users '
    const ctx = analyzeCompletionContext(text, text.length)
    expect(ctx.word).toBe('')
    expect(ctx.activeTable?.table).toBe('users')
  })

  it('(i) schema-qualified qualifier with unmatched FROM table → activeTable null (no fallback)', () => {
    const text = 'SELECT u.name, public.us FROM users u'
    const ctx = analyzeCompletionContext(text, text.indexOf('public.us') + 'public.us'.length)
    expect(ctx.qualifier).toBe('public.')
    expect(ctx.isAfterDot).toBe(true)
    expect(ctx.activeTable).toBeNull()
  })

  it('(j) quoted qualifier matches the table name (unquoted before compare)', () => {
    const text = 'SELECT "users". FROM users'
    const ctx = analyzeCompletionContext(text, text.indexOf('"users".') + '"users".'.length)
    expect(ctx.qualifier).toBe('"users".')
    expect(ctx.isAfterDot).toBe(true)
    expect(ctx.activeTable?.table).toBe('users')
  })

  it('(k) multi-segment qualifier never matches a bare FROM table', () => {
    const text = 'SELECT * FROM app.public.'
    const ctx = analyzeCompletionContext(text, text.length)
    expect(ctx.qualifier).toBe('app.public.')
    expect(ctx.isAfterDot).toBe(true)
    expect(ctx.activeTable).toBeNull()
  })

  it('ignores fake references and semicolons in literals at a statement boundary', () => {
    const text = 'SELECT \'it\'\'s; FROM hidden\' FROM users u WHERE u.; SELECT 1'
    const ctx = analyzeCompletionContext(text, text.indexOf('.;') + 1)
    expect(ctx.tableRefs).toEqual([
      { table: 'users', alias: 'u' },
    ])
    expect(ctx.activeTable?.table).toBe('users')
    expect(analyzeCompletionContext(text, text.indexOf('hidden')).inString).toBe(true)
  })
})

it.each([
  ['SELECT \'it\'|\'s\'', true, false],
  ['SELECT /* note *|/', false, true],
  ['SELECT /|* note */', false, true],
  ['SELECT -|- note', false, true],
  ['SELECT /* note */|', false, false],
  ['SELECT "a"|"b"', false, false],
  ['SELECT `a`|`b`', false, false],
] as const)('captures the cursor inside a paired token in %s', (sql, inString, inComment) => {
  expect(analyzeCompletionContext(sql.replace('|', ''), sql.indexOf('|'))).toMatchObject({ inComment, inString })
})
