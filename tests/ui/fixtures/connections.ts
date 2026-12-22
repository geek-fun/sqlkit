import type { ServerConfig } from '../../../src/datasources'
import type { TauriMock } from './app'
import { expect } from './app'

export const demoConnection = (id: string, name: string, db_type: string, database: string, port: number): ServerConfig => ({
  id,
  name,
  db_type,
  database,
  port,
  host: 'database.invalid',
  username: 'tester',
})

export const warehouse = demoConnection('warehouse', 'Local Warehouse', 'MySQL', 'inventory', 3306)
export const ledger = demoConnection('ledger', 'Staging Ledger', 'PostgreSQL', 'accounting', 5432)
const tableByDatabase: Record<string, string> = {
  inventory: 'orders',
  archive: 'archived_orders',
  accounting: 'payments',
}
const files = [
  {
    file_name: 'balances.sql',
    file_path: '/queries/balances.sql',
    folder: 'queries',
    modified_at: 30,
    size_bytes: 20,
  },
  {
    file_name: 'scratch.sql',
    file_path: '/queries/scratch.sql',
    folder: 'queries',
    modified_at: 20,
    size_bytes: 20,
  },
  {
    file_name: 'inventory.sql',
    file_path: '/queries/inventory.sql',
    folder: 'queries',
    modified_at: 10,
    size_bytes: 20,
  },
]

export const setupConnections = (tauri: TauriMock) => {
  tauri.handle('list_connections', () => [warehouse, ledger])
  tauri.handle('list_ssh_profiles', () => [])
  tauri.handle('connect_server', ({ config }) => {
    const { database } = config as ServerConfig
    return { is_connected: true, current_database: database }
  })
  tauri.handle('list_databases', ({ connectionId }) => {
    const databases = connectionId === warehouse.id
      ? ['inventory', 'archive']
      : ['accounting']
    return databases.map(name => ({ name, is_system: false }))
  })
  tauri.handle('list_schemas', ({ connectionId }) => connectionId === ledger.id
    ? ['public']
    : [])
  tauri.handle('list_tables', ({ database }) => [
    { name: tableByDatabase[String(database)], table_type: 'TABLE' },
  ])
  tauri.handle('list_columns', () => [
    {
      name: 'id',
      data_type: 'int',
      nullable: false,
      is_primary_key: true,
    },
  ])
  tauri.handle('get_table_count', () => 20)
  tauri.handle('get_table_data', ({ connectionId, query }) => {
    expect(connectionId).toBe(warehouse.id)
    expect(query).toMatchObject({ database: 'inventory', table: 'orders' })
    return {
      columns: ['id', 'sku', 'quantity'],
      columnTypes: ['int', 'varchar', 'int'],
      rows: Array.from({ length: 20 }, (_, index) => ({ id: index + 1, sku: `ITEM-${1000 + index}`, quantity: (index * 7) % 53 })),
    }
  })
  tauri.handle('list_saved_queries', () => files)
  tauri.handle('read_saved_queries_metadata', () => ({
    queries: {
      '/queries/balances.sql': {
        connectionId: ledger.id,
        connectionName: ledger.name,
        modifiedAt: 30,
        createdAt: 30,
      },
      '/queries/inventory.sql': {
        connectionId: warehouse.id,
        connectionName: warehouse.name,
        modifiedAt: 10,
        createdAt: 10,
      },
    },
  }))
  tauri.handle('load_query_file', ({ filePath }) => ({
    success: true,
    content: filePath === '/queries/balances.sql'
      ? 'SELECT 10 AS balance;'
      : 'SELECT 1;',
  }))
}
