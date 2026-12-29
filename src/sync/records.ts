import type { ServerConnection } from '@/store/connectionStore'
import type { SslMode } from '@/types/connection'
import { isCqlDatabase, SSL_MODES } from '@/types/connection'
import { DatabaseType } from '@/types/databaseType'

type Profile = {
  kind: 'connection'
  name: string
  group: string
  engine: DatabaseType
  host: string
  port: number
  database: string
  ssl: SslMode
  readOnly: boolean
}
export type WorkspaceRecord = Profile | {
  kind: 'query' | 'favorite' | 'template' | 'snippet' | 'history'
  name: string
  text: string
  database: string
  connectionId?: string
}

const engines = new Set(Object.values(DatabaseType))
const fileTypes = new Set([
  DatabaseType.SQLITE,
  DatabaseType.SQLCIPHER,
  DatabaseType.DUCKDB,
  DatabaseType.ACCESS,
])
export const localFile = (type: DatabaseType) => fileTypes.has(type)
const secret = /(?:password|passwd|pwd|api[-_ ]?key|secret|token|authorization|cookie|private[-_ ]?key)["'\x60]?\s*[:=](?!\s*(?::\w+|\?|\$\d+)(?:[\s,;)]|$))|\b(?:bearer|identified\s+by)\s+['"\w]|\bpassword\s+(?!(?:from|as|is|and|or|where|like|in|desc|asc)\b)['"\w]|-----BEGIN [^-]*PRIVATE KEY|[\w+.-]+:\/\/[^\s/]*@|\bAKIA[A-Z0-9]{16}\b|\bjdbc:|(?:postgres(?:ql)?|mysql|mariadb|sqlserver|oracle|mongodb|redis):\/\/|\/Users\/|\/home\/|[a-z]:\\|file:\/\//i
const hasBasicCredentials = (value: string) => {
  for (const [,token] of value.matchAll(/\bbasic\s+([a-z0-9+/]+={0,2})/gi)) {
    try {
      if (atob(token).includes(':'))
        return true
    }
    catch { continue }
  }
  return false
}
const safe = (value: string, max: number) => {
  if (typeof value !== 'string' || value.length > max || value.includes(String.fromCharCode(0)) || secret.test(value) || hasBasicCredentials(value))
    throw new Error('unsafe')
  return value
}
const identifier = (value: string, max = 256) => {
  if (/[/\\\r\n?#]/.test(safe(value, max)))
    throw new Error('unsafe')
  return value.trim()
}

// Serialize fields individually. A profile also carries SSH, passwords and local paths.
export function previewConnection(c: ServerConnection): Profile {
  const local = localFile(c.type)
  return {
    kind: 'connection',
    name: c.name,
    group: '',
    engine: c.type,
    host: local ? '' : c.host,
    port: local ? 0 : c.port,
    database: local
      ? ''
      : c.database ?? '',
    readOnly: c.readOnly === true,
    ssl: c.ssl.mode,
  }
}

export function localProfile(c: Profile): ServerConnection {
  return {
    type: c.engine,
    name: c.name,
    host: c.host,
    port: c.port,
    database: c.database,
    readOnly: c.readOnly,
    ssl: { mode: c.ssl },
  }
}

export function portable(item: WorkspaceRecord): WorkspaceRecord {
  const name = identifier(item.name, 160)
  if (!name)
    throw new Error('unsafe')
  const cql = item.kind === 'connection' && isCqlDatabase(item.engine)
    && /^[\w.-]+\?localdatacenter=[\w.-]+$/.test(item.database)
  const database = cql
    ? safe(item.database, 256)
    : identifier(item.database)
  if (item.kind === 'connection') {
    const { engine, port, ssl, readOnly } = item
    const host = safe(item.host, 300).trim()
    if (!engines.has(engine) || !SSL_MODES.includes(ssl) || typeof readOnly !== 'boolean'
      || (localFile(engine)
        ? !!host || !!database || port !== 0
        : !/^(?:[\w.-]+|\[[a-f0-9:]+\]|[a-f0-9]*:[a-f0-9:]+)$/i.test(host) || !Number.isInteger(port) || port < 1 || port > 65535)) {
      throw new Error('unsafe')
    }
    return {
      kind: 'connection',
      name,
      engine,
      host,
      port,
      database,
      ssl,
      readOnly,
      group: identifier(item.group, 100),
    }
  }
  const { kind, connectionId } = item
  if (![
    'query',
    'favorite',
    'template',
    'snippet',
    'history',
  ].includes(kind)) {
    throw new Error('unsupported')
  }
  if (connectionId !== undefined && (typeof connectionId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(connectionId)))
    throw new Error('unsafe')
  const text = kind === 'favorite'
    ? identifier(item.text)
    : safe(item.text, 60000)
  if (kind === 'favorite'
    ? !database && !text
    : !text.trim()) {
    throw new Error('unsafe')
  }
  return {
    kind,
    name,
    text,
    database,
    ...(connectionId
      ? { connectionId }
      : {}),
  }
}

export function readRecord(value: unknown): WorkspaceRecord | null {
  if (!value || typeof value !== 'object')
    return null
  const data = value as WorkspaceRecord
  if (![
    'connection',
    'query',
    'favorite',
    'template',
    'snippet',
    'history',
  ].includes(data.kind)) {
    return null
  }
  if (data.kind === 'connection' && (!engines.has(data.engine) || !SSL_MODES.includes(data.ssl)))
    return null
  try {
    const item = portable(data)
    return Object.keys(data).every(field => Object.keys(item).includes(field))
      ? item
      : null
  }
  catch (error) {
    if (error instanceof Error && error.message === 'unsafe')
      return null
    throw error
  }
}
