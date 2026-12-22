import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppLanguage } from './AppConfig';
import { DatabaseConfig } from '../types/database';

interface InitResult {
  created: boolean;
  path: string;
  recreated: boolean;
}

interface InitialFileConfig {
  language: AppLanguage;
  introspection?: {
    outputDir: string;
  };
  migrations?:
    | {
        outputDir: string;
        fileNamePattern: 'timestamp-prefix' | 'prefix-timestamp';
        disableForeignKeys?: boolean;
        disableTableExistsCheck?: boolean;
        exportOnlyInDataTables?: boolean;
        testDatabase?: string | { registry?: string; image: string };
        connectionName?: string;
        skip?: boolean;
      }
    | Array<{
        outputDir: string;
        fileNamePattern: 'timestamp-prefix' | 'prefix-timestamp';
        disableForeignKeys?: boolean;
        disableTableExistsCheck?: boolean;
        exportOnlyInDataTables?: boolean;
        testDatabase?: string | { registry?: string; image: string };
        connectionName?: string;
        skip?: boolean;
      }>;
  connection?: Partial<DatabaseConfig>;
  connections?: Record<string, Partial<DatabaseConfig> & { skip?: boolean }>;
}

const defaultConfig: InitialFileConfig = {
  language: 'pt-BR',
  migrations: {
    outputDir: 'db-utility-migrations',
    fileNamePattern: 'timestamp-prefix',
    disableForeignKeys: false,
    disableTableExistsCheck: false,
    exportOnlyInDataTables: false,
  },
  connection: {
    type: 'mysql',
    host: 'localhost',
    port: 3306,
    username: 'root',
    password: 'password',
    database: 'database_name',
    ssl: false,
    connectTimeoutMs: 15000,
    encrypted: false,
  },
};

export class ConfigInitializer {
  static init(cwd: string, force = false): InitResult {
    const filePath = join(cwd, 'dbutility.config.json');
    const exists = existsSync(filePath);

    if (exists && !force) {
      return {
        created: false,
        path: filePath,
        recreated: false,
      };
    }

    const content = JSON.stringify(defaultConfig, null, 2);
    writeFileSync(filePath, `${content}\n`, 'utf-8');

    return {
      created: true,
      path: filePath,
      recreated: exists,
    };
  }
}
