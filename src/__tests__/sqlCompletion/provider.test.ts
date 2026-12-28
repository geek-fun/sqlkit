import type { StoreMetadata } from '@/composables/sqlCompletion/metadata'
import type { SchemaSnapshot } from '@/composables/sqlCompletion/types'
import { invoke } from '@tauri-apps/api/core'
import { analyzeCompletionContext } from '@/composables/sqlCompletion/analyzer'
import { buildSuggestions } from '@/composables/sqlCompletion/builder'
import { getDialectProfile } from '@/composables/sqlCompletion/dialects'
/**
 * @jest-environment node
 */
import { SchemaMetadataService } from '@/composables/sqlCompletion/metadata'
import { createProvider, emptySnapshot, SQL_DIALECT_IDS } from '@/composables/sqlCompletion/provider'

jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))
beforeEach(() => jest.clearAllMocks())

const fakeStore: StoreMetadata = {
  databases: [
    { name: 'app', is_system: false },
  ],
  schemas: {
    app: ['public', 'reports'],
  },
  tables: {
    'app': [
      { name: 'users', schema: 'public' },
    ],
    'app.reports': [
      { name: 'events' },
      { name: 'users' },
    ],
    'app.public': [
      { name: 'users', schema: 'public' },
    ],
  },
}

function makeService() {
  return new SchemaMetadataService({
    getMetadata: () => fakeStore,
  })
}

const deps = {
  metadataService: makeService(),
  analyze: analyzeCompletionContext,
  build: buildSuggestions,
  profiles: getDialectProfile,
}

type FakeModel = {
  isDisposed: () => boolean
  getVersionId: () => number
  getValue: () => string
  getOffsetAt: (pos: { lineNumber: number, column: number }) => number
  getWordUntilPosition: (pos: { lineNumber: number, column: number }) => { startColumn: number, endColumn: number }
}

function makeModel(text: string): FakeModel {
  const lineStarts = [0]
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n')
      lineStarts.push(i + 1)
  }
  return {
    isDisposed: () => false,
    getVersionId: () => 1,
    getValue: () => text,
    getOffsetAt: (pos) => {
      const start = lineStarts[pos.lineNumber - 1] ?? 0
      return start + pos.column - 1
    },
    getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
  }
}

function makeFakeMonaco() {
  const registered: { language: string, provider: unknown }[] = []
  return {
    languages: {
      registerCompletionItemProvider: jest.fn((language: string, provider: unknown) => {
        registered.push({ language, provider })
        return {
          dispose: jest.fn(),
        }
      }),
      CompletionItemKind: {
        Keyword: 0,
        Function: 1,
        TypeParameter: 2,
        Class: 3,
        Field: 4,
        Module: 5,
        Folder: 6,
      },
    },
    registered,
  }
}

type ProviderHandler = {
  provideCompletionItems: (model: unknown, position: { lineNumber: number, column: number }) => { suggestions: Array<{ label: string, kind: number }> }
  resolveCompletionItem: (item: unknown) => Promise<unknown>
}

function providerOf(fake: ReturnType<typeof makeFakeMonaco>, id: string): ProviderHandler {
  return fake.registered.find(r => r.language === id)?.provider as unknown as ProviderHandler
}

describe('completion provider', () => {
  it.each([
    [
      'app.',
      ['public', 'reports'],
    ],
    [
      'app.public.',
      ['users'],
    ],
    [
      'reports.',
      ['events', 'users'],
    ],
  ] as const)('distinguishes PostgreSQL schemas from unqualified tables for %s', (qualifier, labels) => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, deps)
    provider.register()
    const sql = `SELECT * FROM ${qualifier}`
    const model = makeModel(sql)
    provider.setContext(model as never, { dialectId: 'pgsql', connectionId: 'c1', database: 'app' })
    const result = providerOf(fake, 'pgsql').provideCompletionItems(model, { lineNumber: 1, column: sql.length + 1 })
    expect(result.suggestions.map(s => s.label)).toEqual(labels)
    expect(invoke).not.toHaveBeenCalled()
  })

  it.each(['mysql', 'sql'] as const)('uses only the qualified database for %s tables and columns', async (dialectId) => {
    const fake = makeFakeMonaco()
    const metadataService = new SchemaMetadataService({
      getMetadata: () => ({
        databases: ['app', 'other_db'].map(name => ({ name, is_system: false })),
        schemas: {},
        tables: {
          app: [
            { name: 'orders' },
          ],
          other_db: [
            { name: 'users' },
          ],
        },
      }),
    })
    const provider = createProvider(fake as never, { ...deps, metadataService })
    provider.register()
    const complete = async (sql: string) => {
      const model = makeModel(sql.replace('|', ''))
      provider.setContext(model as never, { dialectId, connectionId: 'c1', database: 'app' })
      const result = await providerOf(fake, dialectId).provideCompletionItems(model, { lineNumber: 1, column: sql.indexOf('|') + 1 })
      return result.suggestions.map(s => s.label)
    }
    expect(await complete('SELECT * FROM other_db.|')).toEqual(['users'])
    expect(await complete('SELECT * FROM |')).not.toContain('users')
    expect(invoke).not.toHaveBeenCalled()
    jest.mocked(invoke).mockResolvedValue([
      { name: 'email', data_type: 'text' },
    ])
    expect(await complete('SELECT u.| FROM other_db.users u')).toEqual(['email'])
    expect(invoke).toHaveBeenCalledWith('list_columns', {
      connectionId: 'c1',
      database: 'other_db',
      schema: undefined,
      tableName: 'users',
    })
  })

  it('(a) registers a provider for all 6 SQL dialect ids', () => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, deps)
    const disposables = provider.register()
    expect(fake.languages.registerCompletionItemProvider).toHaveBeenCalledTimes(6)
    expect(fake.registered.map(r => r.language)).toEqual([...SQL_DIALECT_IDS])
    expect(disposables).toHaveLength(6)
    expect(providerOf(fake, 'pgsql')).toMatchObject({
      triggerCharacters: ['.'],
    })
    disposables.forEach(d => d.dispose())
  })

  it('(b) no context → sync empty suggestions, no throw', () => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, deps)
    provider.register()
    const model = makeModel('SELECT ')
    const handler = providerOf(fake, 'sql')
    const result = handler.provideCompletionItems(model, { lineNumber: 1, column: 8 })
    expect(result).toEqual({ suggestions: [] })
  })

  it('(b2) setContext with snapshot → table suggestion appears (empty word)', () => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, deps)
    provider.register()
    const model = makeModel('SELECT FROM ')
    provider.setContext(model as never, { connectionId: 'c1', database: 'app', schema: 'public' })
    const handler = providerOf(fake, 'sql')
    const result = handler.provideCompletionItems(model, { lineNumber: 1, column: 13 })
    const labels = result.suggestions.map((s: { label: string }) => s.label)
    expect(labels).toContain('users')
  })

  it('(c) after alias dot → column suggestions with kind Field', () => {
    const fake = makeFakeMonaco()
    const svc = new SchemaMetadataService({
      getMetadata: () => fakeStore,
    })
    const localProvider = createProvider(fake as never, { ...deps, metadataService: svc })
    localProvider.register()
    const model = makeModel('SELECT u. FROM users u')
    localProvider.setContext(model as never, { connectionId: 'c1', database: 'app', schema: 'public' })
    const snapshot: SchemaSnapshot = {
      databases: [
        { name: 'app', isSystem: false },
      ],
      schemasByDb: {},
      tablesByKey: {},
      columnsByTable: {
        'c1|app|public|users': [
          { name: 'id', dataType: 'int4' },
          { name: 'email', dataType: 'text' },
        ],
      },
      derivedTables: {},
      hasSchemaData: true,
    }
    localProvider.contexts.set(model as never, {
      connId: 'c1',
      database: 'app',
      schema: 'public',
      dialectId: 'sql',
      snapshot,
    })
    const handler = providerOf(fake, 'sql')
    const result = handler.provideCompletionItems(model, { lineNumber: 1, column: 10 })
    const labels = result.suggestions.map((s: { label: string }) => s.label)
    expect(labels).toEqual(['email', 'id'])
    expect(result.suggestions[0].kind).toBe(4)
  })

  it.each([
    [
      'pgsql',
      'SELECT u.em| FROM users u',
      'public',
      'email',
    ],
    [
      'pgsql',
      'SELECT u.| FROM reports.users AS u',
      'reports',
      'report_id',
    ],
    [
      'pgsql',
      'SELECT * FROM users WHERE em|;',
      'public',
      'email',
    ],
    [
      'mysql',
      'SELECT u.| FROM app.users u',
      undefined,
      'email',
    ],
    [
      'mysql',
      'SELECT em| FROM users',
      undefined,
      'email',
    ],
  ] as const)('loads the right columns on first use for %s %s', async (dialectId, sql, schema, label) => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, {
      ...deps,
      metadataService: makeService(),
    })
    provider.register()
    const model = makeModel(sql.replace('|', ''))
    const position = { lineNumber: 1, column: sql.indexOf('|') + 1 }
    provider.setContext(model as never, { dialectId, connectionId: 'c1', database: 'app' })
    const handler = providerOf(fake, dialectId)
    const request = jest.mocked(invoke).mockResolvedValue([
      { name: label, data_type: 'text' },
    ])
    const result = await handler.provideCompletionItems(model, position)
    expect(result.suggestions).toContainEqual(expect.objectContaining({ label, kind: 4 }))
    expect(request).toHaveBeenCalledWith('list_columns', {
      connectionId: 'c1',
      database: 'app',
      schema,
      tableName: 'users',
    })
    expect(handler.provideCompletionItems(model, position)).toEqual(result)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('discards pending columns when the model switches connections', async () => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, {
      ...deps,
      metadataService: makeService(),
    })
    provider.register()
    const model = makeModel('SELECT u. FROM users u')
    const input = { database: 'app', dialectId: 'pgsql' as const }
    provider.setContext(model as never, { ...input, connectionId: 'a' })
    jest.mocked(invoke).mockResolvedValue([
      { name: 'email' },
    ])
    const pending = providerOf(fake, 'pgsql').provideCompletionItems(model, { lineNumber: 1, column: 10 })
    provider.setContext(model as never, { ...input, connectionId: 'b' })
    expect(await pending).toEqual({ suggestions: [] })
  })

  it('keeps schema filters independent without a selected schema', () => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, {
      ...deps,
      metadataService: makeService(),
    })
    provider.register()
    const model = makeModel('SELECT * FROM reports.')
    provider.setContext(model as never, { dialectId: 'pgsql', connectionId: 'a', database: 'app' })
    const result = providerOf(fake, 'pgsql').provideCompletionItems(model, { lineNumber: 1, column: 23 })
    expect(result.suggestions.map(s => s.label)).toEqual(['events', 'users'])
    expect(invoke).not.toHaveBeenCalled()
  })

  it('(d) WeakMap entry removed on clearModel', () => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, deps)
    provider.register()
    const model = makeModel('SEL')
    provider.setContext(model as never, { connectionId: 'c1', database: 'app', schema: 'public' })
    expect(provider.contexts.has(model as never)).toBe(true)
    provider.clearModel(model as never)
    expect(provider.contexts.has(model as never)).toBe(false)
  })

  it('(e) resolveCompletionItem returns the item as-is (async signature)', async () => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, deps)
    provider.register()
    const item = { label: 'users', kind: 3, insertText: 'users' }
    const handler = providerOf(fake, 'sql')
    const resolved = await handler.resolveCompletionItem(item)
    expect(resolved).toEqual(item)
  })

  it('(g) null model → empty suggestions, no throw', () => {
    const fake = makeFakeMonaco()
    const provider = createProvider(fake as never, deps)
    provider.register()
    const handler = providerOf(fake, 'sql')
    expect(handler.provideCompletionItems(null, { lineNumber: 1, column: 1 })).toEqual({ suggestions: [] })
  })

  it('emptySnapshot has hasSchemaData false', () => {
    expect(emptySnapshot().hasSchemaData).toBe(false)
  })
})
