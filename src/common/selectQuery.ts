import { DatabaseType } from '@/types/databaseType'

// Databases speaking the MySQL dialect quote identifiers with backticks.
const MYSQL_LIKE_DB_TYPES = new Set<DatabaseType>([
  DatabaseType.MYSQL,
  DatabaseType.MARIADB,
  DatabaseType.TIDB,
  DatabaseType.OCEANBASE,
  DatabaseType.TDSQL,
  DatabaseType.POLARDB,
  DatabaseType.DORIS,
  DatabaseType.SELECTDB,
  DatabaseType.STARROCKS,
  DatabaseType.DATABEND,
  DatabaseType.GOLDENDB,
  DatabaseType.MANTICORESEARCH,
  DatabaseType.SINGLESTOREMEMSQL,
  DatabaseType.CLOUDSQLMYSQL,
])

export function quoteIdentifier(name: string, dbType: DatabaseType | undefined): string {
  if (dbType === DatabaseType.SQLSERVER)
    return `[${name.replace(/\]/g, ']]')}]`
  if (dbType && MYSQL_LIKE_DB_TYPES.has(dbType))
    return `\`${name.replace(/`/g, '``')}\``
  return `"${name.replace(/"/g, '""')}"`
}

export function buildSelectTopN(table: { name: string }, schema: string | undefined, n: number, dbType: DatabaseType | undefined): string {
  const tableRef = schema
    ? `${quoteIdentifier(schema, dbType)}.${quoteIdentifier(table.name, dbType)}`
    : quoteIdentifier(table.name, dbType)
  if (dbType === DatabaseType.SQLSERVER)
    return `SELECT TOP ${n} * FROM ${tableRef};`
  if (dbType === DatabaseType.ORACLE || dbType === DatabaseType.OCEANBASE_ORACLE)
    return `SELECT * FROM ${tableRef} FETCH FIRST ${n} ROWS ONLY;`
  return `SELECT * FROM ${tableRef} LIMIT ${n};`
}
