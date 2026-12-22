import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildIntrospectionWarnings,
  filterSchemaByDataTables,
  getMigrationConfigs,
  isMigrationSkipped,
  resolveDisableForeignKeys,
  resolveDisableTableExistsCheck,
  resolveExportOnlyInDataTables,
  resolveMigrationBackup,
  resolveMigrationConnectionName,
  resolveMigrationConnectionSkipReason,
  resolveMigrationOutputDir,
  resolveShouldRunMigrationTests,
} from '../../../src/cli/helpers';
import { AppConfig, MigrationConfig } from '../../../src/config/AppConfig';
import { DbUtilityError } from '../../../src/errors/DbUtilityError';
import { DatabaseSchema } from '../../../src/types/introspection';

describe('CLI Helpers - resolveMigrationOutputDir', () => {
  const cwd = '/test/cwd';
  const mockAppConfig: AppConfig = {
    language: 'en',
    introspection: { outputDir: 'intro' },
    migrations: { outputDir: 'config-migrations', fileNamePattern: 'timestamp-prefix' },
  };

  it('deve usar a opção da CLI se fornecida', () => {
    const result = resolveMigrationOutputDir(cwd, 'cli-migrations', mockAppConfig);
    expect(result).toBe('cli-migrations');
  });

  it('deve usar o outputDir do AppConfig se a opção da CLI não for fornecida', () => {
    const result = resolveMigrationOutputDir(cwd, undefined, mockAppConfig);
    expect(result).toBe(join(cwd, 'config-migrations'));
  });

  it('deve preservar outputDir absoluto vindo do arquivo de configuração', () => {
    const absoluteOutputDir = '/tmp/dbutility-migrations';
    const result = resolveMigrationOutputDir(cwd, undefined, {
      ...mockAppConfig,
      migrations: { outputDir: absoluteOutputDir, fileNamePattern: 'timestamp-prefix' },
    });

    expect(result).toBe(absoluteOutputDir);
  });

  it('deve usar o fallback hardcoded se não houver CLI nem AppConfig migration dir', () => {
    // Simulando um AppConfig vazio ou sem migrations (embora o loader garanta defaults, é bom testar o fallback da função)
    const emptyConfig = { ...mockAppConfig, migrations: undefined } as unknown as AppConfig;
    const result = resolveMigrationOutputDir(cwd, undefined, emptyConfig);
    expect(result).toBe(join(cwd, 'exports', 'migrations'));
  });
});

describe('CLI Helpers - buildIntrospectionWarnings', () => {
  const messages = {
    schemaLimitSummary: 'summary',
    tablesOverColumnLimit: (count: number) => `tables:${count}`,
    tableOverColumnLimitItem: (tableName: string, columnCount: number) =>
      `table:${tableName}:${columnCount}`,
    indexesOverKeyColumnLimit: (count: number) => `indexes:${count}`,
    indexOverKeyColumnLimitItem: (tableName: string, indexName: string, keyColumnCount: number) =>
      `index:${tableName}:${indexName}:${keyColumnCount}`,
    schemaLimitMetadataHint: 'metadata-hint',
  };

  it('should return no warnings when schema is within limits', () => {
    const schema: DatabaseSchema = {
      tables: [
        {
          name: 'Customers',
          columns: [
            {
              name: 'ID',
              dataType: 'int',
              isNullable: false,
              hasDefault: false,
              isPrimaryKey: true,
              isUnique: true,
              isAutoIncrement: true,
            },
          ],
          indexes: [],
          foreignKeys: [],
        },
      ],
    };

    expect(buildIntrospectionWarnings(schema, messages)).toEqual([]);
  });

  it('should build warnings for oversized tables and indexes', () => {
    const columnNames = Array.from({ length: 33 }, (_, index) => `COL_${index + 1}`);
    const schema: DatabaseSchema = {
      tables: [
        {
          name: 'LPUBLIC',
          columns: columnNames.map((name) => ({
            name,
            dataType: 'varchar',
            isNullable: true,
            hasDefault: false,
            isPrimaryKey: false,
            isUnique: false,
            isAutoIncrement: false,
          })),
          indexes: [
            {
              name: 'LXLPUBLIC_01',
              columns: columnNames,
              isPrimary: false,
              isUnique: false,
            },
          ],
          foreignKeys: [],
        },
      ],
    };

    expect(buildIntrospectionWarnings(schema, messages)).toEqual([
      'summary',
      'tables:1',
      'table:LPUBLIC:33',
      'indexes:1',
      'index:LPUBLIC:LXLPUBLIC_01:33',
      'metadata-hint',
    ]);
  });
});

describe('CLI Helpers - resolveDisableForeignKeys', () => {
  const baseMigrationConfig: MigrationConfig = {
    outputDir: 'migrations',
    fileNamePattern: 'timestamp-prefix',
    disableForeignKeys: false,
    disableTableExistsCheck: false,
  };
  const baseConfig: AppConfig = {
    language: 'en',
    introspection: { outputDir: 'intro' },
    migrations: baseMigrationConfig,
  };

  it('deve priorizar a flag da CLI quando habilitada', () => {
    const result = resolveDisableForeignKeys(true, {
      ...baseConfig,
      migrations: {
        ...baseMigrationConfig,
        disableForeignKeys: false,
      },
    });

    expect(result).toBe(true);
  });

  it('deve usar a configuração do arquivo quando a flag não for informada', () => {
    const result = resolveDisableForeignKeys(undefined, {
      ...baseConfig,
      migrations: {
        ...baseMigrationConfig,
        disableForeignKeys: true,
      },
    });

    expect(result).toBe(true);
  });

  it('deve retornar false por padrão quando nada for configurado', () => {
    const result = resolveDisableForeignKeys(undefined, baseConfig);

    expect(result).toBe(false);
  });

  it('deve forçar true quando exportOnlyInDataTables estiver habilitado', () => {
    const result = resolveDisableForeignKeys(undefined, {
      ...baseConfig,
      migrations: {
        ...baseMigrationConfig,
        exportOnlyInDataTables: true,
        disableForeignKeys: false,
      },
    });

    expect(result).toBe(true);
  });
});

describe('CLI Helpers - resolveDisableTableExistsCheck', () => {
  const baseMigrationConfig: MigrationConfig = {
    outputDir: 'migrations',
    fileNamePattern: 'timestamp-prefix',
    disableTableExistsCheck: false,
  };
  const baseConfig: AppConfig = {
    language: 'en',
    introspection: { outputDir: 'intro' },
    migrations: baseMigrationConfig,
  };

  it('deve priorizar a flag da CLI quando habilitada', () => {
    const result = resolveDisableTableExistsCheck(true, {
      ...baseConfig,
      migrations: {
        ...baseMigrationConfig,
        disableTableExistsCheck: false,
      },
    });

    expect(result).toBe(true);
  });

  it('deve usar a configuração do arquivo quando a flag não for informada', () => {
    const result = resolveDisableTableExistsCheck(undefined, {
      ...baseConfig,
      migrations: {
        ...baseMigrationConfig,
        disableTableExistsCheck: true,
      },
    });

    expect(result).toBe(true);
  });

  it('deve retornar false por padrão quando nada for configurado', () => {
    const result = resolveDisableTableExistsCheck(undefined, baseConfig);

    expect(result).toBe(false);
  });
});

describe('CLI Helpers - resolveExportOnlyInDataTables', () => {
  const baseMigrationConfig: MigrationConfig = {
    outputDir: 'migrations',
    fileNamePattern: 'timestamp-prefix',
    exportOnlyInDataTables: false,
  };
  const baseConfig: AppConfig = {
    language: 'en',
    introspection: { outputDir: 'intro' },
    migrations: baseMigrationConfig,
  };

  it('deve usar a configuração do arquivo quando habilitada', () => {
    const result = resolveExportOnlyInDataTables({
      ...baseConfig,
      migrations: {
        ...baseMigrationConfig,
        exportOnlyInDataTables: true,
      },
    });

    expect(result).toBe(true);
  });

  it('deve retornar false por padrão quando nada for configurado', () => {
    const result = resolveExportOnlyInDataTables(baseConfig);

    expect(result).toBe(false);
  });
});

describe('CLI Helpers - resolveMigrationBackup', () => {
  const baseMigrationConfig: MigrationConfig = {
    outputDir: 'migrations',
    fileNamePattern: 'timestamp-prefix',
    backup: false,
  };
  const baseConfig: AppConfig = {
    language: 'en',
    introspection: { outputDir: 'intro' },
    migrations: baseMigrationConfig,
  };

  it('deve priorizar a flag --backup da CLI quando habilitada', () => {
    const result = resolveMigrationBackup(true, baseConfig);

    expect(result).toBe(true);
  });

  it('deve usar o backup do arquivo de configuração quando a flag não for informada', () => {
    const result = resolveMigrationBackup(undefined, {
      ...baseConfig,
      migrations: {
        ...baseMigrationConfig,
        backup: true,
      },
    });

    expect(result).toBe(true);
  });

  it('deve retornar false por padrão quando nada for configurado', () => {
    const result = resolveMigrationBackup(undefined, baseConfig);

    expect(result).toBe(false);
  });
});

describe('CLI Helpers - filterSchemaByDataTables', () => {
  it('deve manter apenas as tabelas listadas em dataTables', () => {
    const schema: DatabaseSchema = {
      tables: [
        {
          name: 'Users',
          columns: [],
          indexes: [],
          foreignKeys: [],
        },
        {
          name: 'Posts',
          columns: [],
          indexes: [],
          foreignKeys: [],
        },
        {
          name: 'AuditLog',
          schemaName: 'audit',
          columns: [],
          indexes: [],
          foreignKeys: [],
        },
      ],
    };

    const filtered = filterSchemaByDataTables(schema, ['users', { table: 'audit.AuditLog' }]);

    expect(filtered.tables.map((table) => `${table.schemaName ?? 'dbo'}.${table.name}`)).toEqual([
      'dbo.Users',
      'audit.AuditLog',
    ]);
  });
});

describe('CLI Helpers - getMigrationConfigs', () => {
  it('deve retornar um array mesmo quando migrations for um objeto único', () => {
    const config: AppConfig = {
      language: 'en',
      introspection: { outputDir: 'intro' },
      migrations: {
        outputDir: 'migrations',
        fileNamePattern: 'timestamp-prefix',
      },
    };

    expect(getMigrationConfigs(config)).toHaveLength(1);
  });

  it('deve preservar todos os itens quando migrations for um array', () => {
    const config: AppConfig = {
      language: 'en',
      introspection: { outputDir: 'intro' },
      migrations: [
        {
          outputDir: 'migrations/a',
          fileNamePattern: 'timestamp-prefix',
          connectionName: 'first',
        },
        {
          outputDir: 'migrations/b',
          fileNamePattern: 'prefix-timestamp',
          connectionName: 'second',
        },
      ],
    };

    expect(getMigrationConfigs(config)).toEqual(config.migrations);
  });
});

describe('CLI Helpers - resolveMigrationConnectionName', () => {
  it('deve priorizar a conexão informada via CLI', () => {
    const migrationConfig: MigrationConfig = {
      outputDir: 'migrations',
      fileNamePattern: 'timestamp-prefix',
      connectionName: 'file-connection',
    };

    expect(resolveMigrationConnectionName('cli-connection', migrationConfig)).toBe(
      'cli-connection',
    );
  });

  it('deve usar a conexão do item de migration quando a CLI não informar uma conexão', () => {
    const migrationConfig: MigrationConfig = {
      outputDir: 'migrations',
      fileNamePattern: 'timestamp-prefix',
      connectionName: 'file-connection',
    };

    expect(resolveMigrationConnectionName(undefined, migrationConfig)).toBe('file-connection');
  });
});

describe('CLI Helpers - isMigrationSkipped', () => {
  it('deve retornar true quando skip estiver habilitado no item de migration', () => {
    const migrationConfig: MigrationConfig = {
      outputDir: 'migrations',
      fileNamePattern: 'timestamp-prefix',
      skip: true,
    };

    expect(isMigrationSkipped(migrationConfig)).toBe(true);
  });

  it('deve retornar false quando skip não estiver definido ou for false', () => {
    const withoutSkip: MigrationConfig = {
      outputDir: 'migrations',
      fileNamePattern: 'timestamp-prefix',
    };

    expect(isMigrationSkipped(withoutSkip)).toBe(false);
    expect(isMigrationSkipped({ ...withoutSkip, skip: false })).toBe(false);
  });
});

describe('CLI Helpers - resolveMigrationConnectionSkipReason', () => {
  const migrationConfig: MigrationConfig = {
    outputDir: 'migrations',
    fileNamePattern: 'timestamp-prefix',
    connectionName: 'tenantA',
  };

  it('deve retornar not-found quando a conexão não existir no arquivo de configuração', () => {
    const error = new DbUtilityError('CONNECTION_CONFIG_NOT_FOUND', 'tenantA');

    expect(resolveMigrationConnectionSkipReason(error, undefined, migrationConfig)).toBe(
      'not-found',
    );
  });

  it('deve retornar skipped quando a conexão estiver ignorada com skip', () => {
    const error = new DbUtilityError('CONNECTION_SKIPPED', 'tenantA');

    expect(resolveMigrationConnectionSkipReason(error, undefined, migrationConfig)).toBe('skipped');
  });

  it('não deve pular o item quando a conexão foi informada via CLI', () => {
    const error = new DbUtilityError('CONNECTION_SKIPPED', 'tenantA');

    expect(resolveMigrationConnectionSkipReason(error, 'tenantA', migrationConfig)).toBeUndefined();
  });

  it('não deve pular o item quando ele não declara connectionName', () => {
    const error = new DbUtilityError('CONNECTION_SKIPPED', 'tenantA');

    expect(
      resolveMigrationConnectionSkipReason(error, undefined, {
        outputDir: 'migrations',
        fileNamePattern: 'timestamp-prefix',
      }),
    ).toBeUndefined();
  });

  it('não deve pular o item para erros de outro tipo', () => {
    const error = new DbUtilityError('CONNECTION_FAILED');

    expect(resolveMigrationConnectionSkipReason(error, undefined, migrationConfig)).toBeUndefined();
  });
});

describe('CLI Helpers - resolveShouldRunMigrationTests', () => {
  it('deve executar testes quando a flag --test for informada', () => {
    expect(resolveShouldRunMigrationTests(true, false)).toBe(true);
  });

  it('deve executar testes automaticamente quando backup estiver habilitado', () => {
    expect(resolveShouldRunMigrationTests(undefined, true)).toBe(true);
  });

  it('não deve executar testes quando nem --test nem backup estiverem habilitados', () => {
    expect(resolveShouldRunMigrationTests(undefined, false)).toBe(false);
  });
});
