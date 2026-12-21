import type { Session } from '@/mobile/session'
import { workspace } from '@/mobile/session'
import { newConnection, profileOf, quote, restoreProfiles, validate } from '@/mobile/sql'

describe('mobile SQL sessions', () => {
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
  it('scopes drafts, results, favorites and row selection to a session and database', () => {
    const session: Session = {
      connection: {
        ...newConnection('mysql'),
        database: 'one',
      },
      workspaces: new Map(),
    }
    const one = workspace(session)
    Object.assign(one, {
      sql: 'SELECT 1',
      selected: 3,
      page: 2,
      filter: 'logs',
      favorites: ['SELECT 1'],
    })
    session.connection.database = 'two'
    expect(workspace(session)).toMatchObject({
      sql: '',
      page: 0,
      filter: '',
      favorites: [],
    })
    expect(workspace(session).selected).toBeUndefined()
    session.connection.database = 'one'
    expect(workspace(session)).toBe(one)
    expect(workspace({
      ...session,
      workspaces: new Map(),
    }).sql).toBe('')
  })
  it('quotes inserted names according to the active engine', () => {
    expect(quote('postgresql', 'odd"table')).toBe('"odd""table"')
    expect(quote('mysql', 'odd`table')).toBe('`odd``table`')
  })
})
