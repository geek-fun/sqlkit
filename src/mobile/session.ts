import type { Connection, ResultSet } from './sql'

export type Workspace = {
  stage: 'editor' | 'results'
  sql: string
  history: string[]
  favorites: string[]
  result?: ResultSet
  resultSql?: string
  page: number
  selected?: number
  frozen: number
  scroll: number
  left: number
  schema?: string
  table?: string
  filter: string
  catalog: boolean
}

export type Session = {
  connection: Connection
  workspaces: Map<string, Workspace>
}

export function workspace(session: Session) {
  const db = session.connection.database
  let state = session.workspaces.get(db)
  if (!state) {
    state = {
      stage: 'editor',
      sql: '',
      history: [],
      favorites: [],
      page: 0,
      frozen: 0,
      scroll: 0,
      left: 0,
      filter: '',
      catalog: false,
    }
    session.workspaces.set(db, state)
  }
  return state
}
