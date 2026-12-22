#!/usr/bin/env node
import { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppConfigLoader,
  MigrationTestDatabaseConfig,
  getPrimaryMigrationConfig,
} from '../config/AppConfig';
import { ConfigInitializer } from '../config/ConfigInitializer';
import { ConfigLoader } from '../config/ConfigLoader';
import { ConnectionFactory } from '../database/ConnectionFactory';
import { DbUtilitySecurityError } from '../database/SqlSafety';
import { DbUtilityError } from '../errors/DbUtilityError';
import { CryptoService } from '../crypto/CryptoService';
import { GeneratorWriter } from '../generators/GeneratorWriter';
import {
  DataMigrationGenerator,
  MigrationGenerationOptions,
  MigrationGenerator,
} from '../generators/GeneratorTypes';
import { MongooseGenerator } from '../generators/MongooseGenerator';
import { PrismaGenerator } from '../generators/PrismaGenerator';
import { SequelizeGenerator } from '../generators/SequelizeGenerator';
import { TypeORMGenerator } from '../generators/TypeORMGenerator';
import { getMessages } from '../i18n/messages';
import { DataExtractor } from '../introspection/DataExtractor';
import { IntrospectionLogger } from '../introspection/IntrospectionLogger';
import { IntrospectionService } from '../introspection/IntrospectionService';
import { ContainerManager } from '../testing/ContainerManager';
import { MigrationTester } from '../testing/MigrationTester';
import { ModelTester } from '../testing/ModelTester';
import { DatabaseConfig, DatabaseType, IDatabaseConnector } from '../types/database';

const appConfig = AppConfigLoader.load();
const messages = getMessages(appConfig.language);

import { VersionChecker } from './VersionChecker';
import {
  buildIntrospectionWarnings,
  filterSchemaByDataTables,
  getMigrationConfigs,
  isMigrationSkipped,
  resolveDisableForeignKeys,
  resolveDisableTableExistsCheck,
  resolveMigrationBackup,
  resolveExportOnlyInDataTables,
  resolveMigrationConnectionName,
  resolveMigrationConnectionSkipReason,
  resolveMigrationOutputDir,
  resolveShouldRunMigrationTests,
} from './helpers';
import { TableData } from '../types/introspection';

const getPackageVersion = (): string => {
  try {
    const packageJsonPath = join(__dirname, '../../package.json');
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
    return packageJson.version;
  } catch {
    return '0.0.0';
  }
};

const program = new Command();

program
  .name('db-utility')
  .alias('dbutility')
  .description(messages.cli.appDescription)
  .version(getPackageVersion(), '-v, --version');

program
  .option('--init', messages.cli.initOptionDescription)
  .option('-f, --force', messages.cli.forceOptionDescription)
  .action(() => {
    // No-op action to prevent help display when only options are passed
  });

const handleCliError = (error: unknown) => {
  if (error instanceof DbUtilitySecurityError) {
    const text =
      error.code === 'UNSAFE_OPERATION'
        ? messages.cli.securitySqlUnsafeOperation
        : messages.cli.securitySqlUnsafeDataSelect;
    console.error(messages.cli.securityError, text);
  } else if (error instanceof DbUtilityError) {
    let text: string;
    switch (error.code) {
      case 'INTROSPECTION_DB_TYPE_REQUIRED':
        text = messages.cli.introspectionDbTypeRequired;
        break;
      case 'INTROSPECTION_DB_TYPE_UNSUPPORTED':
        text = messages.cli.introspectionDbTypeUnsupported;
        break;
      case 'APP_CONFIG_FILE_NOT_FOUND':
        text = messages.cli.appConfigFileNotFound(error.details || '?');
        break;
      case 'APP_CONFIG_FILE_FORMAT_UNSUPPORTED':
        text = messages.cli.appConfigFileFormatUnsupported(error.details || '?');
        break;
      case 'CONFIG_FILE_NOT_FOUND':
        text = messages.cli.configFileNotFound(error.details || '?');
        break;
      case 'CONFIG_FILE_FORMAT_UNSUPPORTED':
        text = messages.cli.configFileFormatUnsupported(error.details || '?');
        break;
      case 'CONFIG_DB_TYPE_OR_CONNECTION_STRING_REQUIRED':
        text = messages.cli.configDbTypeOrConnectionStringRequired;
        break;
      case 'CONFIG_DB_TYPE_REQUIRED':
        text = messages.cli.configDbTypeRequired;
        break;
      case 'CONFIG_DB_CONNECT_TIMEOUT_INVALID':
        text = messages.cli.configDbConnectTimeoutInvalid(error.details || '?');
        break;
      case 'CONNECTION_FAILED':
        text = messages.cli.connectionFailed;
        break;
      case 'CONNECTION_CONFIG_NOT_FOUND':
        text = messages.cli.connectionConfigNotFound(error.details || '?');
        break;
      case 'CONNECTION_SKIPPED':
        text = messages.cli.connectionSkipped(error.details || '?');
        break;
      default:
        text = error.message;
        break;
    }
    console.error(messages.cli.genericError, text);
  } else {
    console.error(
      messages.cli.genericError,
      error instanceof Error ? error.message : String(error),
    );
  }
  process.exit(1);
};

const addConnectionOptions = (cmd: Command) => {
  return cmd
    .option('--conn <name>', messages.cli.optionConnectionName)
    .option('-c, --config <path>', messages.cli.optionConfigPath)
    .option('-t, --type <type>', messages.cli.optionType)
    .option('-H, --host <host>', messages.cli.optionHost)
    .option('-P, --port <port>', messages.cli.optionPort)
    .option('-u, --username <username>', messages.cli.optionUsername)
    .option('-p, --password <password>', messages.cli.optionPassword)
    .option('-d, --database <database>', messages.cli.optionDatabase)
    .option('--ssl', messages.cli.optionSsl)
    .option('--connect-timeout <ms>', messages.cli.optionConnectTimeout);
};

interface CliOptions {
  conn?: string;
  config?: string;
  type?: string;
  host?: string;
  port?: string;
  username?: string;
  password?: string;
  database?: string;
  ssl?: boolean;
  connectTimeout?: string;
  target?: string;
  output?: string;
  data?: boolean;
  tables?: string;
  onlyData?: boolean;
  test?: boolean;
  backup?: boolean;
  sqlLog?: boolean;
  disableForeignKeys?: boolean;
  disableTableExistsCheck?: boolean;
}

const runTest = async (options: {
  target?: string;
  dir?: string;
  engines?: string;
  backup?: boolean;
  testDatabase?: MigrationTestDatabaseConfig;
  sqlLog?: boolean;
}) => {
  const target = options.target || appConfig.target;
  if (!target) {
    throw new Error('Target is required (use --target or config.target)');
  }

  let migrationsDir: string;
  if (options.dir) {
    migrationsDir = options.dir;
  } else {
    const baseOutputDir = resolveMigrationOutputDir(process.cwd(), undefined, appConfig);
    migrationsDir = join(baseOutputDir, target.toLowerCase());
  }

  const engines = options.engines ? options.engines.split(',').map((e) => e.trim()) : undefined;

  const containerManager = new ContainerManager();
  const tester = new MigrationTester(containerManager);

  const primaryMigrationConfig = getPrimaryMigrationConfig(appConfig.migrations);
  const backup = options.backup ?? primaryMigrationConfig.backup;
  const logging = options.sqlLog === false ? false : primaryMigrationConfig.test?.logging !== false;

  await tester.test(target, migrationsDir, engines, backup, options.testDatabase, { logging });
};

const printIntrospectionWarnings = (schema: Parameters<typeof buildIntrospectionWarnings>[0]) => {
  const warnings = buildIntrospectionWarnings(schema, messages.cli);
  warnings.forEach((warning) => console.warn(warning));
};

const getGenerator = (target: string) => {
  switch (target.toLowerCase()) {
    case 'sequelize':
      return new SequelizeGenerator();
    case 'typeorm':
      return new TypeORMGenerator();
    case 'prisma':
      return new PrismaGenerator();
    case 'mongoose':
    case 'mongodb':
      return new MongooseGenerator();
    default:
      throw new Error(`Unknown target: ${target}`);
  }
};

const getConnectionConfig = async (options: CliOptions): Promise<DatabaseConfig> => {
  const overrides: Partial<DatabaseConfig> = {};

  if (options.type) overrides.type = options.type as DatabaseType;
  if (options.host) overrides.host = options.host;
  if (options.port) overrides.port = Number.parseInt(options.port, 10);
  if (options.username) overrides.username = options.username;
  if (options.password) overrides.password = options.password;
  if (options.database) overrides.database = options.database;
  if (options.ssl) overrides.ssl = true;
  if (options.connectTimeout)
    overrides.connectTimeoutMs = Number.parseInt(options.connectTimeout, 10);

  return ConfigLoader.load(options.config, overrides, options.conn);
};

const withConnection = async (
  options: CliOptions,
  action: (connector: IDatabaseConnector, config: DatabaseConfig) => Promise<void>,
) => {
  let connector: IDatabaseConnector | null = null;
  try {
    const config = await getConnectionConfig(options);
    console.log(messages.cli.connecting(config.type));

    connector = ConnectionFactory.create(config);
    await connector.connect();

    await action(connector, config);
  } catch (error) {
    handleCliError(error);
  } finally {
    if (connector) {
      try {
        await connector.disconnect();
        console.log(messages.cli.connectionClosed);
      } catch (disconnectError) {
        // Ignora erros de desconexão se já houve erro principal ou conexão já fechada
        console.warn(
          'Erro ao fechar conexão:',
          disconnectError instanceof Error ? disconnectError.message : String(disconnectError),
        );
      }
    }
  }
};

program
  .command('encrypt')
  .description(
    'Encrypt a plaintext value using DBUTILITY_ENCRYPTION_KEY (use output in encrypted connection fields).',
  )
  .argument('<value>', 'Plaintext value to encrypt')
  .action((value: string) => {
    try {
      const encrypted = CryptoService.encrypt(value);
      console.log(encrypted);
    } catch (error) {
      handleCliError(error);
    }
  });

program
  .command('decrypt')
  .description(
    'Decrypt a value previously produced by the encrypt command using DBUTILITY_ENCRYPTION_KEY.',
  )
  .argument('<value>', 'Encrypted value to decrypt')
  .action((value: string) => {
    try {
      const plaintext = CryptoService.decrypt(value);
      console.log(plaintext);
    } catch (error) {
      handleCliError(error);
    }
  });

const connectCommand = program.command('connect').description(messages.cli.connectDescription);

addConnectionOptions(connectCommand).action(async (options: CliOptions) => {
  await withConnection(options, async () => {
    console.log(messages.cli.connectSuccess);
  });
});

const introspectCommand = program
  .command('introspect')
  .description(messages.cli.introspectDescription);

addConnectionOptions(introspectCommand).action(async (options: CliOptions) => {
  await withConnection(options, async (connector, config) => {
    console.log(messages.cli.introspectConnecting(config.database));

    const service = new IntrospectionService(connector, config);
    const schema = await service.introspect();

    const runDir = IntrospectionLogger.logSchema(config, schema, process.cwd(), appConfig);

    console.log(messages.cli.introspectDone(schema.tables.length));
    console.log(messages.cli.introspectSavedAt(runDir));
    printIntrospectionWarnings(schema);
  });
});

const exportCommand = program
  .command('models')
  .alias('model')
  .description(messages.cli.exportDescription);

addConnectionOptions(exportCommand)
  .option('--target <target>', 'Target ORM: sequelize, typeorm, prisma, mongoose')
  .option('--output <dir>', 'Output directory')
  .option('--test', 'Test generated models')
  .action(async (options: CliOptions) => {
    const target = options.target || appConfig.target;
    if (!target) {
      handleCliError(new Error('Target is required (use --target or config.target)'));
      return;
    }

    await withConnection(options, async (connector, config) => {
      console.log(messages.cli.introspectConnecting(config.database));

      const service = new IntrospectionService(connector, config);
      const schema = await service.introspect();
      printIntrospectionWarnings(schema);

      const generator = getGenerator(target);
      console.log(`Generating models for ${target}...`);

      const files = await generator.generate(schema);
      const baseOutputDir = options.output || join(process.cwd(), 'exports', 'models');
      const outputDir = join(baseOutputDir, target.toLowerCase());

      GeneratorWriter.write(files, outputDir);
      console.log(`Successfully generated ${files.length} files in ${outputDir}`);

      if (options.test) {
        const tester = new ModelTester(config);
        await tester.test(target, outputDir);
      }
    });
  });

const migrateCommand = program
  .command('migrations')
  .alias('migration')
  .alias('migrate')
  .description(messages.cli.migrateDescription);

addConnectionOptions(migrateCommand)
  .option('--target <target>', 'Target ORM: sequelize, typeorm')
  .option('--output <dir>', 'Output directory')
  .option('--data', 'Generate data migration')
  .option('--only-data', 'Generate only data migration')
  .option('--backup', 'Export database backup from container after automatic test execution')
  .option('--no-sql-log', 'Disable SQL logging while running automatic tests')
  .option('--disable-foreign-keys', 'Disable foreign key migration generation')
  .option(
    '--disable-table-exists-check',
    'Disable the default existing-table guard in create-table migrations',
  )
  .option('--tables <tables>', 'Comma separated list of tables to export data from')
  .option('--test', 'Run tests after migration')
  .action(async (options: CliOptions) => {
    const target = options.target || appConfig.target;
    if (!target) {
      handleCliError(new Error('Target is required (use --target or config.target)'));
      return;
    }
    const migrationConfigs = getMigrationConfigs(appConfig);

    for (const [index, migrationConfig] of migrationConfigs.entries()) {
      const connectionName = resolveMigrationConnectionName(options.conn, migrationConfig);
      const itemLabel =
        migrationConfigs.length > 1
          ? `migration item ${index + 1}/${migrationConfigs.length}`
          : 'migration';

      if (isMigrationSkipped(migrationConfig)) {
        console.warn(
          messages.cli.migrationSkippedByConfig(index + 1, migrationConfigs.length, connectionName),
        );
        continue;
      }

      const backupEnabled = resolveMigrationBackup(options.backup, migrationConfig);
      const shouldRunTests = resolveShouldRunMigrationTests(options.test, backupEnabled);

      let connector: IDatabaseConnector | null = null;
      let outputDir: string | undefined;

      try {
        const connectionOptions: CliOptions = {
          ...options,
          ...(connectionName ? { conn: connectionName } : {}),
        };
        const config = await getConnectionConfig(connectionOptions);
        console.log(messages.cli.connectingMigrationItem(config.type, itemLabel, connectionName));

        connector = ConnectionFactory.create(config);
        await connector.connect();

        console.log(messages.cli.introspectConnecting(config.database));

        const service = new IntrospectionService(connector, config);
        const schema = await service.introspect();
        printIntrospectionWarnings(schema);

        const generator = getGenerator(target);

        const exportOnlyInDataTables = resolveExportOnlyInDataTables(migrationConfig);
        const configuredDataTables = migrationConfig.dataTables || [];
        if (exportOnlyInDataTables && configuredDataTables.length === 0) {
          throw new Error(
            'You must configure config.migrations.dataTables when migrations.exportOnlyInDataTables is true',
          );
        }

        const isDataEnabled = options.data || migrationConfig.data;
        const generateData = options.onlyData || isDataEnabled;
        const generateSchema = !options.onlyData;
        const migrationOptions: MigrationGenerationOptions = {
          disableForeignKeys: resolveDisableForeignKeys(
            options.disableForeignKeys,
            migrationConfig,
          ),
          disableTableExistsCheck: resolveDisableTableExistsCheck(
            options.disableTableExistsCheck,
            migrationConfig,
          ),
          databaseType: config.type,
          testDatabase: migrationConfig.testDatabase,
        };
        const schemaToGenerate = exportOnlyInDataTables
          ? filterSchemaByDataTables(schema, configuredDataTables)
          : schema;

        let extractedData: TableData[] = [];
        if (generateData) {
          const splitedTables = options.tables
            ? options.tables.split(',').map((t) => t.trim())
            : configuredDataTables;
          const tables = exportOnlyInDataTables ? configuredDataTables : splitedTables;

          if (tables.length === 0) {
            throw new Error(
              'You must specify at least one table via --tables or config.migrations.dataTables when using --data or --only-data',
            );
          }

          const tableNames = tables.map((t) => (typeof t === 'string' ? t : t.table));
          console.log(`Extracting data from tables: ${tableNames.join(', ')}...`);
          const extractor = new DataExtractor(connector, config.type);
          extractedData = await extractor.extract(schema, tables);
        }

        const version = await connector.getVersion();
        const dbInfo = {
          type: config.type,
          version: version,
          databaseName: config.database,
          timestamp: new Date().toISOString(),
        };

        const baseOutputDir = resolveMigrationOutputDir(
          process.cwd(),
          options.output,
          migrationConfig,
        );
        outputDir = join(baseOutputDir, target.toLowerCase());

        if (generateSchema) {
          if (!('generateMigrations' in generator)) {
            throw new Error(`Target ${target} does not support migration generation`);
          }

          const migrationGenerator = generator as MigrationGenerator;

          console.log(`Generating migrations for ${target} (${itemLabel})...`);
          const files = await migrationGenerator.generateMigrations(
            schemaToGenerate,
            isDataEnabled ? extractedData : undefined,
            migrationOptions,
          );

          GeneratorWriter.clean(outputDir);
          GeneratorWriter.write(files, outputDir);
          GeneratorWriter.write(
            [
              {
                fileName: 'database-info.json',
                content: JSON.stringify(dbInfo, null, 2),
              },
            ],
            outputDir,
          );

          console.log(`Successfully generated ${files.length} migration files in ${outputDir}`);
        } else if (generateData) {
          if (!('generateDataMigrations' in generator)) {
            throw new Error(`Target ${target} does not support data migration generation`);
          }

          console.log(`Generating data migrations for ${target} (${itemLabel})...`);
          const dataMigrationGenerator = generator as unknown as DataMigrationGenerator;
          const files = await dataMigrationGenerator.generateDataMigrations(extractedData);

          GeneratorWriter.clean(outputDir);
          GeneratorWriter.write(files, outputDir);
          GeneratorWriter.write(
            [
              {
                fileName: 'database-info.json',
                content: JSON.stringify(dbInfo, null, 2),
              },
            ],
            outputDir,
          );

          console.log(`Successfully generated ${files.length} seed files in ${outputDir}`);
        }
      } catch (error) {
        const connectionSkipReason = resolveMigrationConnectionSkipReason(
          error,
          options.conn,
          migrationConfig,
        );

        if (connectionSkipReason === 'not-found') {
          console.warn(
            messages.cli.migrationSkippedConnectionNotFound(
              migrationConfig.connectionName as string,
              index + 1,
            ),
          );
          continue;
        }

        if (connectionSkipReason === 'skipped') {
          console.warn(
            messages.cli.migrationSkippedConnectionDisabled(
              migrationConfig.connectionName as string,
              index + 1,
            ),
          );
          continue;
        }

        console.error(messages.cli.migrationItemFailed(itemLabel, connectionName));
        handleCliError(error);
      } finally {
        if (connector) {
          try {
            await connector.disconnect();
            console.log(messages.cli.connectionClosed);
          } catch (disconnectError) {
            console.warn(
              'Erro ao fechar conexão:',
              disconnectError instanceof Error ? disconnectError.message : String(disconnectError),
            );
          }
        }
      }

      if (shouldRunTests && outputDir) {
        console.log('\nStarting tests...');
        try {
          await runTest({
            target,
            dir: outputDir,
            backup: backupEnabled,
            testDatabase: migrationConfig.testDatabase,
            sqlLog: options.sqlLog,
          });
        } catch (error) {
          handleCliError(error);
        }
      }
    }
  });

const testCommand = program.command('test').description('Test generated migrations');

testCommand
  .option('--target <target>', 'Target ORM: sequelize, typeorm')
  .option('--dir <dir>', 'Migrations directory')
  .option(
    '--engines <engines>',
    'Comma separated list of engines to test (e.g. postgres:14,mysql:8)',
  )
  .option('--backup', 'Export database backup from container')
  .option('--no-sql-log', 'Disable SQL logging while running migrations')
  .action(
    async (options: {
      target?: string;
      dir?: string;
      engines?: string;
      backup?: boolean;
      sqlLog?: boolean;
    }) => {
      try {
        const configTestDatabase = getPrimaryMigrationConfig(appConfig.migrations).testDatabase;
        await runTest({ ...options, testDatabase: configTestDatabase });
      } catch (error) {
        handleCliError(error);
      }
    },
  );

(async () => {
  const checker = new VersionChecker(getPackageVersion(), appConfig.versionCheck);
  const shouldContinue = await checker.check();

  if (!shouldContinue) {
    return;
  }

  program.parse(process.argv);

  const rootOptions = program.opts() as { init?: boolean; force?: boolean };
  const hasSubCommand = program.args && program.args.length > 0;

  if (rootOptions.init && !hasSubCommand) {
    const result = ConfigInitializer.init(process.cwd(), rootOptions.force === true);
    if (result.recreated) {
      console.log(messages.cli.initRecreated(result.path));
    } else if (result.created) {
      console.log(messages.cli.initCreated(result.path));
    } else {
      console.log(messages.cli.initAlreadyExists(result.path));
    }
  } else if (!hasSubCommand) {
    program.help({ error: false });
  }
})();
