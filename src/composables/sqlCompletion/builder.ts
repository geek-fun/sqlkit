/**
 * SuggestionBuilder (Layer 3) — pure assembly of completion suggestions.
 *
 * Input: CompletionContext + SchemaSnapshot + DialectProfile + host context.
 * Output: Suggestion[] — no I/O, no monaco, no document access.
 */

import type { CompletionContext, DialectProfile, SchemaSnapshot, Suggestion } from './types'
import { columnKey } from './types'

const MAX_SUGGESTIONS = 100

export type BuilderOptions = {
  connectionId: string
  currentDb: string | null
  currentSchema: string | null
}

const ORDER: Record<Suggestion['kind'], number> = {
  keyword: 0,
  function: 1,
  type: 2,
  table: 4,
  column: 3,
  schema: 5,
  database: 6,
}

function matchesPrefix(label: string, word: string): boolean {
  return label.toLowerCase().startsWith(word.toLowerCase())
}

/** Rank: exact prefix match (word at start) ranks higher than contains; sortPrefix breaks ties. */
function compareSuggestions(a: Suggestion, b: Suggestion): number {
  const orderDiff = ORDER[a.kind] - ORDER[b.kind]
  if (orderDiff !== 0)
    return orderDiff
  const sortDiff = (a.sortPrefix ?? 0) - (b.sortPrefix ?? 0)
  if (sortDiff !== 0)
    return sortDiff
  return a.label.localeCompare(b.label)
}

function keywordSuggestions(word: string, dialect: DialectProfile): Suggestion[] {
  const lower = word.toLowerCase()
  return dialect.keywords
    .filter(k => k.toLowerCase().startsWith(lower))
    .map(k => ({ label: k, kind: 'keyword' as const, insertText: k }))
}

function functionSuggestions(word: string, dialect: DialectProfile): Suggestion[] {
  const lower = word.toLowerCase()
  return dialect.functions
    .filter(f => f.toLowerCase().startsWith(lower))
    .map(f => ({
      label: f,
      kind: 'function' as const,
      insertText: dialect.noParenFunctions.includes(f)
        ? f
        : `${f}()`,
    }))
}

function typeSuggestions(word: string, dialect: DialectProfile): Suggestion[] {
  const lower = word.toLowerCase()
  return dialect.types
    .filter(t => t.toLowerCase().startsWith(lower))
    .map(t => ({ label: t, kind: 'type' as const, insertText: t }))
}

const isDatabaseQualifier = (dialect: DialectProfile, snapshot: SchemaSnapshot, db: string, name?: string) =>
  dialect.id === 'mysql' || (dialect.id === 'sql' && name !== undefined
    && !snapshot.schemasByDb[db]?.length && snapshot.databases.some(database => database.name === name))

export const columnTargets = (
  ctx: CompletionContext,
  snapshot: SchemaSnapshot,
  dialect: DialectProfile,
  opts: BuilderOptions,
) => {
  const db = opts.currentDb ?? snapshot.databases[0]?.name
  if (!db || ctx.inComment || ctx.inString || ctx.expectsTable)
    return []
  const refs = ctx.isAfterDot
    ? (ctx.activeTable
        ? [ctx.activeTable]
        : [])
    : ctx.tableRefs
  const defaultSchema = dialect.id === 'pgsql' && snapshot.schemasByDb[db]?.includes('public')
    ? 'public'
    : undefined
  return refs.map((ref) => {
    const qualifiedDb = isDatabaseQualifier(dialect, snapshot, db, ref.schema)
    const database = qualifiedDb
      ? ref.schema ?? db
      : db
    const schema = qualifiedDb
      ? undefined
      : ref.schema ?? opts.currentSchema ?? defaultSchema
    const table = snapshot.derivedTables[ref.table] ?? ref.table
    const key = columnKey(opts.connectionId, database, schema, table)
    const scope = schema
      ? `${database}.${schema}`
      : database
    return {
      database,
      schema,
      table,
      key,
      scope,
      qualifier: ref.alias ?? ref.table,
    }
  })
}

const columnSuggestions = (
  ctx: CompletionContext,
  snapshot: SchemaSnapshot,
  dialect: DialectProfile,
  opts: BuilderOptions,
): Suggestion[] => {
  const targets = columnTargets(ctx, snapshot, dialect, opts)
  const columns = targets.flatMap(({ key, qualifier }) =>
    (snapshot.columnsByTable[key] ?? [])
      .filter(c => matchesPrefix(c.name, ctx.word))
      .map(column => ({ column, qualifier })),
  )
  const names = new Set<string>()
  const duplicates = new Set<string>()
  columns.forEach(({ column }) => {
    if (names.has(column.name))
      duplicates.add(column.name)
    names.add(column.name)
  })
  return columns.map(({ column, qualifier }) => {
    const ambiguous = duplicates.has(column.name)
    return {
      label: column.name,
      kind: 'column',
      insertText: ambiguous
        ? `${qualifier}.${column.name}`
        : column.name,
      detail: ambiguous
        ? [qualifier, column.dataType].filter(Boolean).join(' · ')
        : column.dataType,
      documentation: column.isPrimaryKey ? 'Primary key' : undefined,
    }
  })
}

const buildObjectSuggestions = (
  ctx: CompletionContext,
  snapshot: SchemaSnapshot,
  dialect: DialectProfile,
  opts: BuilderOptions,
): Suggestion[] => {
  if (ctx.activeTable && !ctx.expectsTable)
    return columnSuggestions(ctx, snapshot, dialect, opts).sort(compareSuggestions)

  const segments = ctx.qualifier.split('.').map(s => s.trim().replace(/^["`]|["`]$/g, '')).filter(Boolean)
  const db = opts.currentDb ?? snapshot.databases[0]?.name ?? ''
  const first = segments[0]
  if (!first || segments.length > 2)
    return []
  const isDatabase = isDatabaseQualifier(dialect, snapshot, db, first)
  const schemas = snapshot.schemasByDb[first]
  if (segments.length === 1 && !isDatabase && schemas?.length) {
    return schemas.filter(s => matchesPrefix(s, ctx.word))
      .map(s => ({ label: s, kind: 'schema' as const, insertText: s }))
      .sort(compareSuggestions)
  }
  const scope = segments.length === 2
    ? segments.join('.')
    : isDatabase
      ? first
      : `${db}.${first}`
  const tables = snapshot.tablesByKey[scope] ?? []
  return tables.filter(t => matchesPrefix(t, ctx.word))
    .map(t => ({ label: t, kind: 'table' as const, insertText: t }))
    .sort(compareSuggestions)
}

function buildTableSuggestions(ctx: CompletionContext, snapshot: SchemaSnapshot, opts: BuilderOptions): Suggestion[] {
  if (!snapshot.hasSchemaData)
    return []
  const db = opts.currentDb ?? snapshot.databases[0]?.name ?? ''
  if (!db)
    return []
  const key = opts.currentSchema && snapshot.tablesByKey[`${db}.${opts.currentSchema}`]
    ? `${db}.${opts.currentSchema}`
    : db
  const tables = snapshot.tablesByKey[key] ?? snapshot.tablesByKey[db] ?? []
  return tables
    .filter(t => matchesPrefix(t, ctx.word))
    .map(t => ({ label: t, kind: 'table' as const, insertText: t }))
}

function buildSchemaSuggestions(ctx: CompletionContext, snapshot: SchemaSnapshot, opts: BuilderOptions): Suggestion[] {
  const db = opts.currentDb ?? snapshot.databases[0]?.name ?? ''
  if (!db)
    return []
  return (snapshot.schemasByDb[db] ?? [])
    .filter(s => matchesPrefix(s, ctx.word))
    .map(s => ({ label: s, kind: 'schema' as const, insertText: s }))
}

function buildDatabaseSuggestions(ctx: CompletionContext, snapshot: SchemaSnapshot): Suggestion[] {
  return snapshot.databases
    .filter(d => matchesPrefix(d.name, ctx.word))
    .map(d => ({ label: d.name, kind: 'database' as const, insertText: d.name }))
}

export function buildSuggestions(
  ctx: CompletionContext,
  snapshot: SchemaSnapshot,
  dialect: DialectProfile,
  opts: BuilderOptions,
): Suggestion[] {
  if (ctx.inComment || ctx.inString)
    return []

  if (ctx.isAfterDot) {
    return buildObjectSuggestions(ctx, snapshot, dialect, opts).slice(0, MAX_SUGGESTIONS)
  }

  // With an empty word, keyword/function/type suggestions are noise (they would
  // all match); only object names are useful, e.g. tables right after FROM.
  const lexical: Suggestion[] = ctx.word === ''
    ? []
    : [
        ...keywordSuggestions(ctx.word, dialect),
        ...functionSuggestions(ctx.word, dialect),
        ...typeSuggestions(ctx.word, dialect),
      ]
  const suggestions: Suggestion[] = [
    ...lexical,
    ...columnSuggestions(ctx, snapshot, dialect, opts),
    ...buildTableSuggestions(ctx, snapshot, opts),
    ...buildSchemaSuggestions(ctx, snapshot, opts),
    ...buildDatabaseSuggestions(ctx, snapshot),
  ]
  return suggestions.sort(compareSuggestions).slice(0, MAX_SUGGESTIONS)
}
