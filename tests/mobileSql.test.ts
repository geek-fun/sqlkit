import { readEditorPreferences } from '@/common/editorPreferences'
import { activeTab, addTab, clearWorkspace, closeTab, databaseState, drafts, newSession, openQuery, selectTab } from '@/mobile/session'
import { newConnection, profileOf, quote, restoreProfiles, validate } from '@/mobile/sql'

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
