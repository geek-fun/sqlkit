import type { SqlLanguage } from 'sql-formatter'
import { format } from 'sql-formatter'

export type FormatOptions = {
  tabWidth?: number
  expressionWidth?: number
  keywordCase?: 'upper' | 'lower'
}

export type FormatResult = {
  sql: string
  error: string | null
}

/**
 * Format a SQL string using sql-formatter with the given options.
 *
 * @param sql - The SQL string to format
 * @param dialect - The sql-formatter dialect string (use resolveDialect to get this)
 * @param options - Formatting options
 * @returns A FormatResult containing the formatted SQL or an error message
 */
export function formatSql(sql: string, dialect: string, options: FormatOptions = {}): FormatResult {
  if (!sql || !sql.trim()) {
    return { sql, error: null }
  }

  try {
    const formatted = format(sql, {
      language: dialect as SqlLanguage,
      tabWidth: options.tabWidth ?? 2,
      keywordCase: options.keywordCase ?? 'upper',
      expressionWidth: options.expressionWidth ?? 120,
    })
    return { sql: formatted, error: null }
  }
  catch (err) {
    const message = err instanceof Error
      ? err.message
      : String(err)
    return { sql, error: message }
  }
}

export function formatEditorSql(sql: string, dialect: string, options: { indentWidth: number, lineWidth: number }) {
  return formatSql(sql, dialect, { tabWidth: options.indentWidth, expressionWidth: options.lineWidth })
}
