import { isAbsolute, join } from 'node:path';
import {
  AppConfig,
  DataTableConfig,
  MigrationConfig,
  getMigrationConfigEntries,
  getPrimaryMigrationConfig,
} from '../config/AppConfig';
import { DatabaseSchema } from '../types/introspection';
import { DbUtilityError } from '../errors/DbUtilityError';
import { buildTableKey, getTableKey } from '../utils/TableNameUtils';
import { analyzeSchemaLimits } from '../utils/IndexUtils';

type MigrationConfigSource = AppConfig | MigrationConfig;
const fallbackMigrationConfig: MigrationConfig = {
  fileNamePattern: 'timestamp-prefix',
  backup: false,
  disableForeignKeys: false,
  disableTableExistsCheck: false,
  exportOnlyInDataTables: false,
};

const getMigrationConfig = (source: MigrationConfigSource): MigrationConfig => {
  if ('migrations' in source) {
    return source.migrations
      ? getPrimaryMigrationConfig(source.migrations)
      : fallbackMigrationConfig;
  }

  return source;
};

export const getMigrationConfigs = (appConfig: AppConfig): MigrationConfig[] =>
  getMigrationConfigEntries(appConfig.migrations);

export const resolveMigrationOutputDir = (
  cwd: string,
  cliOutputOption: string | undefined,
  source: MigrationConfigSource,
): string => {
  if (cliOutputOption) {
    return cliOutputOption;
  }

  const migrationConfig = getMigrationConfig(source);

  if (migrationConfig.outputDir) {
    return isAbsolute(migrationConfig.outputDir)
      ? migrationConfig.outputDir
      : join(cwd, migrationConfig.outputDir);
  }

  return join(cwd, 'exports', 'migrations');
};

export const resolveDisableForeignKeys = (
  cliDisableForeignKeys: boolean | undefined,
  source: MigrationConfigSource,
): boolean => {
  if (resolveExportOnlyInDataTables(source)) {
    return true;
  }

  if (cliDisableForeignKeys === true) {
    return true;
  }

  return getMigrationConfig(source).disableForeignKeys ?? false;
};

export const resolveDisableTableExistsCheck = (
  cliDisableTableExistsCheck: boolean | undefined,
  source: MigrationConfigSource,
): boolean => {
  if (cliDisableTableExistsCheck === true) {
    return true;
  }

  return getMigrationConfig(source).disableTableExistsCheck ?? false;
};

export const resolveExportOnlyInDataTables = (source: MigrationConfigSource): boolean =>
  getMigrationConfig(source).exportOnlyInDataTables ?? false;

export const filterSchemaByDataTables = (
  schema: DatabaseSchema,
  tables: (string | DataTableConfig)[],
): DatabaseSchema => {
  const tableConfigMap = new Map<string, { columns?: string[] }>();
  const selectedTableKeys = new Set(
    tables.map((entry) => {
      const rawTableName = typeof entry === 'string' ? entry : entry.table;
      const [schemaName, tableName] = parseRequestedTableName(rawTableName);
      const key = buildTableKey(schemaName, tableName);
      if (typeof entry !== 'string' && entry.columns) {
        tableConfigMap.set(key, { columns: entry.columns });
      }
      return key;
    }),
  );

  const filteredTables = schema.tables
    .filter((table) => selectedTableKeys.has(getTableKey(table)))
    .map((table) => {
      const cfg = tableConfigMap.get(getTableKey(table));
      if (!cfg || !cfg.columns || cfg.columns.length === 0) {
        return table;
      }

      const allowedColumns = new Set(cfg.columns);
      const filteredColumns = table.columns.filter((c) => allowedColumns.has(c.name));
      const filteredIndexes = table.indexes.filter(
        (idx) =>
          idx.columns.every((c) => allowedColumns.has(c)) &&
          (idx.includedColumns ?? []).every((c) => allowedColumns.has(c)),
      );
      const filteredForeignKeys = table.foreignKeys.filter(
        (fk) =>
          fk.columns.every((c) => allowedColumns.has(c)) &&
          fk.referencedColumns.every((c) => allowedColumns.has(c)),
      );

      return {
        ...table,
        columns: filteredColumns,
        indexes: filteredIndexes,
        foreignKeys: filteredForeignKeys,
      };
    });

  return {
    ...schema,
    tables: filteredTables,
  };
};

export const resolveMigrationBackup = (
  cliBackup: boolean | undefined,
  source: MigrationConfigSource,
): boolean => {
  if (cliBackup === true) {
    return true;
  }

  return getMigrationConfig(source).backup ?? false;
};

const parseRequestedTableName = (value: string): [string | undefined, string] => {
  const parts = value.split('.');
  if (parts.length === 2) {
    return [parts[0], parts[1]];
  }

  return [undefined, value];
};

export const resolveShouldRunMigrationTests = (
  cliTest: boolean | undefined,
  backupEnabled: boolean,
): boolean => {
  if (cliTest === true) {
    return true;
  }

  return backupEnabled;
};

export const resolveMigrationConnectionName = (
  cliConnectionName: string | undefined,
  migrationConfig: MigrationConfig,
): string | undefined => cliConnectionName ?? migrationConfig.connectionName;

export const isMigrationSkipped = (migrationConfig: MigrationConfig): boolean =>
  migrationConfig.skip === true;

export type MigrationConnectionSkipReason = 'not-found' | 'skipped';

/**
 * Resolves whether a failed connection resolution should skip the whole migration
 * item instead of aborting the command. Only items that reference their own
 * connection by name (connectionName) are skipped; an explicit --conn on the CLI
 * always aborts with the original error.
 */
export const resolveMigrationConnectionSkipReason = (
  error: unknown,
  cliConnectionName: string | undefined,
  migrationConfig: MigrationConfig,
): MigrationConnectionSkipReason | undefined => {
  if (!(error instanceof DbUtilityError)) {
    return undefined;
  }

  if (cliConnectionName !== undefined || migrationConfig.connectionName === undefined) {
    return undefined;
  }

  if (error.code === 'CONNECTION_CONFIG_NOT_FOUND') {
    return 'not-found';
  }

  if (error.code === 'CONNECTION_SKIPPED') {
    return 'skipped';
  }

  return undefined;
};

export interface IntrospectionWarningMessages {
  schemaLimitSummary: string;
  tablesOverColumnLimit: (count: number) => string;
  tableOverColumnLimitItem: (tableName: string, columnCount: number) => string;
  indexesOverKeyColumnLimit: (count: number) => string;
  indexOverKeyColumnLimitItem: (
    tableName: string,
    indexName: string,
    keyColumnCount: number,
  ) => string;
  schemaLimitMetadataHint: string;
}

export const buildIntrospectionWarnings = (
  schema: DatabaseSchema,
  messages: IntrospectionWarningMessages,
): string[] => {
  const analysis = analyzeSchemaLimits(schema);

  if (
    analysis.tablesOverColumnLimit.length === 0 &&
    analysis.indexesOverKeyColumnLimit.length === 0
  ) {
    return [];
  }

  const warnings = [messages.schemaLimitSummary];

  if (analysis.tablesOverColumnLimit.length > 0) {
    warnings.push(messages.tablesOverColumnLimit(analysis.tablesOverColumnLimit.length));
    warnings.push(
      ...analysis.tablesOverColumnLimit.map((table) =>
        messages.tableOverColumnLimitItem(table.tableName, table.columnCount),
      ),
    );
  }

  if (analysis.indexesOverKeyColumnLimit.length > 0) {
    warnings.push(messages.indexesOverKeyColumnLimit(analysis.indexesOverKeyColumnLimit.length));
    warnings.push(
      ...analysis.indexesOverKeyColumnLimit.map((index) =>
        messages.indexOverKeyColumnLimitItem(
          index.tableName,
          index.indexName,
          index.keyColumnCount,
        ),
      ),
    );
  }

  warnings.push(messages.schemaLimitMetadataHint);
  return warnings;
};
