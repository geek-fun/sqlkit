import { invoke } from '@tauri-apps/api/core'
import { readEditorPreferences } from '@/common/editorPreferences'
import { activeTab, addTab, clearWorkspace, closeTab, databaseState, drafts, newSession, openQuery, selectTab, stopSession } from '@/mobile/session'
import { createOperation, newConnection, profileOf, quote, restoreProfiles, validate } from '@/mobile/sql'

jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))

describe('mobile SQL sessions', () => {
  it('restores only valid editor preferences supported by both renderers', () => {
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

  it('whitelists persisted fields and rejects invalid or duplicate profiles', () => {
    const config = {
      ...newConnection('postgresql'),
      host: 'db.test',
      database: 'demo',
      username: 'reader',
      password: 'secret',
      ca: 'pem',
      sql: 'SELECT 1',
    }
    const profile = profileOf(config)
    for (const field of ['username', 'password', 'ca', 'sql']) expect(profile).not.toHaveProperty(field)
    expect(
      restoreProfiles(JSON.stringify([
        null,
        { ...profile, engine: 'other' },
        config,
        config,
      ])),
    ).toEqual([profile])
    expect(restoreProfiles('bad-json')).toEqual([])
    expect(restoreProfiles('{}')).toEqual([])
    expect(profile.port).toBe(5432)
    expect(validate({ ...profile, host: 'name:password@db.test' })).toBe('invalid')
    expect(validate({ ...profile, port: 65536 })).toBe('invalidPort')
  })
  it('uses the tree database for new queries without retargeting active or saved queries', () => {
    const session = newSession({
      ...newConnection('mysql'),
      database: 'one',
    })
    const one = activeTab(session)
    databaseState(session, 'one').favorites = ['SELECT 1']
    Object.assign(one, { sql: 'SELECT 1', selected: 3, page: 2 })
    session.tree.database = 'two'
    expect(activeTab(session)).toBe(one)
    expect(one).toMatchObject({ database: 'one', selected: 3, page: 2 })
    const two = addTab(session)
    expect(two.database).toBe('two')
    two.sql = one.sql
    expect(drafts(session)).toEqual([two])
    openQuery(session, one.sql, 'one')
    expect(activeTab(session)).toBe(one)
    expect(session.tree.database).toBe('two')
    clearWorkspace(session, true)
    expect(session.tabs).toHaveLength(0)
    expect(databaseState(session, 'two').favorites).toEqual(['SELECT 1'])
    expect(session.tree.database).toBe('one')
  })
  it('keeps independent tabs per target and reuses matching SQL without overwriting drafts', () => {
    const s = newSession({
      ...newConnection('mysql'),
      database: 'one',
    })
    const first = activeTab(s)
    first.sql = 'SELECT 1'
    first.page = 2
    const second = addTab(s)
    second.sql = 'SELECT 2'
    openQuery(s, 'SELECT 1')
    expect(activeTab(s)).toBe(first)
    expect(first.page).toBe(2)
    openQuery(s, 'SELECT 3')
    expect(s.tabs.map(t => t.sql)).toEqual(['SELECT 1', 'SELECT 2', 'SELECT 3'])
    s.tree.database = 'two'
    const other = addTab(s)
    openQuery(s, 'SELECT 1')
    expect(activeTab(s)).toBe(other)
    selectTab(s, second)
    expect(s.connection.database).toBe('one')
    closeTab(s, first)
    expect(activeTab(s)).toBe(second)
    closeTab(s, second)
    expect(activeTab(s).sql).toBe('SELECT 3')
    closeTab(s, activeTab(s))
    expect(activeTab(s)).toBe(other)
    closeTab(s, other)
    expect(s.active).toBeNull()
    expect(s.tabs).toHaveLength(0)
    expect(addTab(s).id).toBeGreaterThan(other.id)
  })
  it('quotes inserted names according to the active engine', () => {
    expect(quote('postgresql', 'odd"table')).toBe('"odd""table"')
    expect(quote('mysql', 'odd`table')).toBe('`odd``table`')
  })
})

describe('mobile SQL requests', () => {
  const ipc = jest.mocked(invoke)
  const connection = {
    ...newConnection('mysql'),
    host: '[::1]',
    database: 'one',
    timeout: 1,
  }
  const action = { kind: 'query', sql: 'SELECT 1' } as const
  const result = {
    rows: [
      ['1'],
    ],
    columns: [
      { name: 'id', kind: 'int' },
    ],
    truncated: false,
  }
  const pendingRead = () => {
    let finish!: (value: unknown) => void
    ipc.mockReturnValueOnce(new Promise((resolve) => {
      finish = resolve
    }))
    return finish
  }

  beforeEach(() => {
    ipc.mockReset().mockResolvedValue(null)
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('ignores duplicate starts and a late response after the tab closes', async () => {
    const session = newSession(connection)
    const tab = activeTab(session)
    const apply = jest.fn()
    const finish = pendingRead()
    const read = tab.operation.run(connection, action, apply)
    await tab.operation.run(connection, action, apply)
    expect(ipc).toHaveBeenCalledTimes(1)
    const request = ipc.mock.calls[0][1] as { id: string }
    expect(request).toMatchObject({
      action,
      config: { host: '::1', port: 3306, database: 'one' },
    })
    closeTab(session, tab)
    closeTab(session, tab)
    expect(ipc).toHaveBeenCalledTimes(2)
    expect(ipc).toHaveBeenLastCalledWith('mobile_cancel', { id: request.id })
    finish(result)
    await read
    expect(apply).not.toHaveBeenCalled()
    expect(tab.operation.busy.value).toBe(false)
    expect(tab.operation.error.value).toBeUndefined()
    openQuery(session, 'SELECT 2')
    expect(activeTab(session).database).toBe('one')
  })

  it('times out once and does not clear a newer operation when the old one finishes', async () => {
    const op = createOperation()
    const apply = jest.fn()
    const reject = jest.fn()
    const first = pendingRead()
    const slow = op.run(connection, action, apply, reject)
    jest.advanceTimersByTime(4000)
    expect(op.error.value).toBe('timeout')
    expect(reject).toHaveBeenCalledTimes(1)
    const second = pendingRead()
    const next = op.run(connection, action, apply, reject)
    first(result)
    await slow
    expect(op.busy.value).toBe(true)
    expect(op.error.value).toBeUndefined()
    expect(apply).not.toHaveBeenCalled()
    second(result)
    await next
    jest.advanceTimersByTime(5000)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(result)
    expect(op.busy.value).toBe(false)
    expect(reject).toHaveBeenCalledTimes(1)
  })

  it('cancels each outstanding tab independently, even if native cleanup fails', async () => {
    const session = newSession(connection)
    const apply = jest.fn()
    const first = activeTab(session)
    const second = addTab(session)
    const reads = [first, second].map(tab => tab.operation.run(connection, action, apply))
    ipc.mockRejectedValueOnce(new Error('already finished'))
    stopSession(session)
    await Promise.all(reads)
    expect(ipc.mock.calls.slice(2)).toEqual(ipc.mock.calls.slice(0, 2).map(([, args]) => [
      'mobile_cancel',
      { id: (args as { id: string }).id },
    ]))
    expect(session.tabs.map(tab => tab.operation.error.value)).toEqual(['cancelled', 'cancelled'])
    expect(apply).not.toHaveBeenCalled()
  })

  it.each([
    ['unsafeSql', 'unsafeSql'],
    ['transport details', 'failed'],
  ])('maps %s without forwarding raw errors', async (failure, expected) => {
    const op = createOperation()
    const reject = jest.fn()
    ipc.mockRejectedValueOnce(failure)
    await op.run(connection, action, jest.fn(), reject)
    expect(op.error.value).toBe(expected)
    expect(reject).toHaveBeenCalledTimes(1)
    expect(op.busy.value).toBe(false)
  })
})
