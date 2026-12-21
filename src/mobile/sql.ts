import type { Group } from '@/components/sidebar/schemaGroups'
import { invoke } from '@tauri-apps/api/core'
import { onBeforeUnmount, ref } from 'vue'

function requestId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
}
export type Engine = 'postgresql' | 'mysql'
export type Profile = {
  id: string
  engine: Engine
  host: string
  port: number
  database: string
  environment: 'dev' | 'stage' | 'prod'
  name: string
  timeout: number
  pinned: boolean
}
export type Connection = { username: string, password: string, ca?: string } & Profile
export type ResultSet = {
  columns: { name: string, kind: string }[]
  rows: (string | null)[][]
  truncated: boolean
}
type Action
  = | { kind: 'probe' | 'databases' | 'schemas' }
    | { kind: Group['name'], schema: string }
    | { kind: 'columns', schema: string, table: string }
    | { kind: 'query', sql: string }
export const engines = { postgresql: 'PostgreSQL', mysql: 'MySQL' }
export function newConnection(engine: Engine): Connection {
  return {
    id: requestId(),
    engine,
    host: '',
    port: engine === 'mysql'
      ? 3306
      : 5432,
    database: '',
    environment: 'dev',
    name: '',
    timeout: 15,
    pinned: false,
    username: '',
    password: '',
  }
}
export function profileOf({
  id,
  engine,
  host,
  port,
  database,
  environment,
  name,
  timeout,
  pinned,
}: Profile): Profile {
  return {
    id,
    engine,
    host: host.trim(),
    port,
    database: database.trim(),
    environment,
    name: name.trim() || host.trim(),
    timeout,
    pinned,
  }
}
export function validate(p: Profile) {
  if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535)
    return 'invalidPort'
  if (
    !/^(?:[\w.-]+|\[[\da-f:]+\]|[\da-f:]+)$/i.test(p.host.trim())
    || !p.database.trim()
    || !Number.isInteger(p.timeout)
    || p.timeout < 1
    || p.timeout > 60
  ) {
    return 'invalid'
  }
}
export function restoreProfiles(data: string | null): Profile[] {
  try {
    const items: unknown = JSON.parse(data || '[]')
    if (!Array.isArray(items))
      return []
    const ids = new Set<string>()
    return items
      .filter((p: Profile) => {
        if (
          !p
          || typeof p.id !== 'string'
          || !p.id
          || ids.has(p.id)
          || !['postgresql', 'mysql'].includes(p.engine)
          || !['dev', 'stage', 'prod'].includes(p.environment)
          || typeof p.pinned !== 'boolean'
          || typeof p.name !== 'string'
          || typeof p.host !== 'string'
          || typeof p.database !== 'string'
          || validate(p)
        ) {
          return false
        }
        ids.add(p.id)
        return true
      })
      .map(profileOf)
  }
  catch {
    return []
  }
}
export function quote(engine: Engine, name: string) {
  const q = engine === 'mysql'
    ? '`'
    : '"'
  return q + name.replaceAll(q, q + q) + q
}
const errors = [
  'cancelled',
  'invalid',
  'failed',
  'timeout',
  'queryError',
  'lost',
  'tooLarge',
  'unsafeSql',
] as const
export function createOperation() {
  const busy = ref(false)
  const error = ref<(typeof errors)[number]>()
  let current: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function cancel(show = true) {
    const id = current
    if (!id)
      return
    current = undefined
    clearTimeout(timer)
    busy.value = false
    error.value = show ? 'cancelled' : undefined
    void invoke('mobile_cancel', { id }).catch(() => {})
  }
  async function run(connection: Connection, action: Action, accept: (result: ResultSet) => void, reject?: () => void) {
    if (current)
      return
    const id = requestId()
    current = id
    error.value = undefined
    busy.value = true
    const { engine, host, port, username, password, database, ca, timeout } = connection
    timer = setTimeout(
      () => {
        if (current === id) {
          cancel(false)
          error.value = 'timeout'
          reject?.()
        }
      },
      (timeout + 3) * 1000,
    )
    try {
      const result = await invoke<ResultSet>('mobile_read', {
        id,
        config: {
          engine,
          host: host.replace(/^\[|\]$/g, ''),
          port,
          username,
          password,
          database,
          ca,
          timeout,
        },
        action,
      })
      if (current === id)
        accept(result)
    }
    catch (e) {
      if (current === id) {
        error.value = errors.find(key => key === e) ?? 'failed'
        reject?.()
      }
    }
    finally {
      if (current === id) {
        current = undefined
        busy.value = false
        clearTimeout(timer)
      }
    }
  }
  return { busy, error, cancel, run }
}

export function useOperation() {
  const op = createOperation()
  onBeforeUnmount(() => op.cancel(false))
  return op
}
