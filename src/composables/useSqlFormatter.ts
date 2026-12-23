import { formatSql } from '@/common/formatSql'
import { DatabaseType } from '@/store/connectionStore'

export { formatSql }
export type { FormatOptions, FormatResult } from '@/common/formatSql'

/**
 * Mapping from DatabaseType enum to sql-formatter dialect strings.
 * PostgreSQL variants map to 'postgresql', MySQL variants to 'mysql', etc.
 */
const dialectMap: Record<string, string> = {
  [DatabaseType.POSTGRESQL]: 'postgresql',
  [DatabaseType.COCKROACHDB]: 'postgresql',
  [DatabaseType.REDSHIFT]: 'redshift',
  [DatabaseType.YUGABYTEDB]: 'postgresql',
  [DatabaseType.TIMESCALEDB]: 'postgresql',
  [DatabaseType.KINGBASEES]: 'postgresql',
  [DatabaseType.GAUSSDB]: 'postgresql',
  [DatabaseType.HIGHGO]: 'postgresql',
  [DatabaseType.UXDB]: 'postgresql',
  [DatabaseType.OPENGAUSS]: 'postgresql',
  [DatabaseType.GBASE8C]: 'postgresql',
  [DatabaseType.QUESTDB]: 'postgresql',
  [DatabaseType.VASTBASE]: 'postgresql',
  [DatabaseType.YASHANDB]: 'oracle',

  [DatabaseType.MYSQL]: 'mysql',
  [DatabaseType.MARIADB]: 'mariadb',
  [DatabaseType.TIDB]: 'tidb',
  [DatabaseType.OCEANBASE]: 'mysql',
  [DatabaseType.TDSQL]: 'mysql',
  [DatabaseType.POLARDB]: 'mysql',
  [DatabaseType.DORIS]: 'mysql',
  [DatabaseType.SELECTDB]: 'mysql',
  [DatabaseType.STARROCKS]: 'mysql',
  [DatabaseType.DATABEND]: 'mysql',
  [DatabaseType.GOLDENDB]: 'mysql',
  [DatabaseType.MANTICORESEARCH]: 'mysql',

  [DatabaseType.SQLITE]: 'sqlite',

  [DatabaseType.SQLSERVER]: 'tsql',

  [DatabaseType.DUCKDB]: 'duckdb',

  [DatabaseType.CLICKHOUSE]: 'clickhouse',

  [DatabaseType.ORACLE]: 'plsql',
  [DatabaseType.DAMENG]: 'plsql',

  [DatabaseType.DB2]: 'db2',

  [DatabaseType.H2]: 'sql',
  [DatabaseType.DERBY]: 'sql',

  [DatabaseType.SNOWFLAKE]: 'snowflake',

  [DatabaseType.XUGUDB]: 'mysql',
  [DatabaseType.GBASE8A]: 'mysql',

  [DatabaseType.TRINO]: 'trino',
  [DatabaseType.PRESTO]: 'trino',

  [DatabaseType.HIVE]: 'hive',

  [DatabaseType.DATABRICKS]: 'spark',

  [DatabaseType.HANA]: 'tsql',
  [DatabaseType.TERADATA]: 'tsql',
  [DatabaseType.VERTICA]: 'postgresql',
  [DatabaseType.EXASOL]: 'tsql',

  [DatabaseType.BIGQUERY]: 'bigquery',

  [DatabaseType.INFORMIX]: 'sql',
  [DatabaseType.KYLIN]: 'sql',
  [DatabaseType.CASSANDRA]: 'sql',
  [DatabaseType.SCYLLADB]: 'sql',
  [DatabaseType.IRIS]: 'sql',
  [DatabaseType.ACCESS]: 'sql',
}

/**
 * Resolve a sql-formatter dialect string from a DatabaseType.
 * Falls back to 'sql' (generic SQL) for unknown types.
 */
export function resolveDialect(dbType: DatabaseType): string {
  return dialectMap[dbType] ?? 'sql'
}

/**
 * Vue composable for SQL formatting.
 * Returns the formatSql function and dialect resolution helper.
 */
export function useSqlFormatter() {
  return { formatSql, resolveDialect }
}
