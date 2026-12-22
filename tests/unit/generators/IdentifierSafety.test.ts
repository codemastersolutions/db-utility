import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { MongooseGenerator } from '../../../src/generators/MongooseGenerator';
import { PrismaGenerator } from '../../../src/generators/PrismaGenerator';
import { SequelizeGenerator } from '../../../src/generators/SequelizeGenerator';
import { TypeORMGenerator } from '../../../src/generators/TypeORMGenerator';
import { DatabaseSchema } from '../../../src/types/introspection';

const assertNoSyntaxErrors = (content: string, fileName: string) => {
  const sourceFile = ts.createSourceFile(
    fileName,
    content,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  const diagnostics = (sourceFile as unknown as { parseDiagnostics: ts.Diagnostic[] })
    .parseDiagnostics;
  const messages = diagnostics.map((diagnostic) =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
  );
  expect(messages).toEqual([]);
};

describe('Column names that are not valid JS identifiers', () => {
  const schema: DatabaseSchema = {
    tables: [
      {
        name: 'BCEmpresas',
        schemaName: 'dbo',
        columns: [
          {
            name: 'CNPJ',
            dataType: 'varchar',
            maxLength: 20,
            isPrimaryKey: true,
            isAutoIncrement: false,
            isNullable: false,
            hasDefault: false,
            isUnique: false,
          },
          {
            name: 'Coluna 2',
            dataType: 'varchar',
            maxLength: 50,
            isPrimaryKey: false,
            isAutoIncrement: false,
            isNullable: true,
            hasDefault: false,
            isUnique: false,
          },
          {
            name: "O'Brien",
            dataType: 'varchar',
            maxLength: 30,
            isPrimaryKey: false,
            isAutoIncrement: false,
            isNullable: true,
            hasDefault: false,
            isUnique: false,
          },
        ],
        indexes: [
          {
            name: 'IX_BCEmpresas_Coluna2',
            columns: ['Coluna 2'],
            isPrimary: false,
            isUnique: false,
          },
        ],
        foreignKeys: [],
      },
    ],
  };

  it('emits a parseable Sequelize migration for spaced column names', async () => {
    const generator = new SequelizeGenerator();
    const [migration] = await generator.generateMigrations(schema, undefined, {
      databaseType: 'mssql',
    });

    expect(migration.content).toContain("'Coluna 2': {");
    expect(migration.content).not.toMatch(/^\s*Coluna 2:/m);
    assertNoSyntaxErrors(migration.content, 'migration.js');
  });

  it('keeps the real column name in the Sequelize create table statement', async () => {
    const generator = new SequelizeGenerator();
    const [migration] = await generator.generateMigrations(schema, undefined, {
      databaseType: 'mssql',
    });

    expect(migration.content).toContain("'Coluna 2': {");
    expect(migration.content).toContain("'O\\'Brien': {");
  });

  it('maps spaced column names to a valid Sequelize attribute with an explicit field', async () => {
    const generator = new SequelizeGenerator();
    const [model] = await generator.generate(schema);

    expect(model.content).toContain('Coluna2: {');
    expect(model.content).toContain("field: 'Coluna 2'");
    assertNoSyntaxErrors(model.content, 'model.ts');
  });

  it('emits a parseable TypeORM migration for spaced column names', async () => {
    const generator = new TypeORMGenerator();
    const [migration] = await generator.generateMigrations(schema, undefined, {
      databaseType: 'mssql',
    });

    expect(migration.content).toContain("name: 'Coluna 2'");
    expect(migration.content).toContain("name: 'O\\'Brien'");
    assertNoSyntaxErrors(migration.content, 'migration.ts');
  });

  it('maps spaced column names to a valid TypeORM property with an explicit name', async () => {
    const generator = new TypeORMGenerator();
    const [model] = await generator.generate(schema);

    expect(model.content).toContain("name: 'Coluna 2'");
    expect(model.content).toContain('Coluna2?: string;');
    expect(model.content).toContain("@Index('IX_BCEmpresas_Coluna2', ['Coluna2'])");
    assertNoSyntaxErrors(model.content, 'entity.ts');
  });

  it('emits a parseable Mongoose model for spaced column names', async () => {
    const generator = new MongooseGenerator();
    const [model] = await generator.generate(schema);

    expect(model.content).toContain("'Coluna 2': {");
    assertNoSyntaxErrors(model.content, 'schema.ts');
  });

  it('maps spaced column names to a valid Prisma field with an explicit map', async () => {
    const generator = new PrismaGenerator();
    const [model] = await generator.generate(schema);

    expect(model.content).toContain('Coluna2 String');
    expect(model.content).toContain('@map("Coluna 2")');
    expect(model.content).toContain('@@index([Coluna2], map: "IX_BCEmpresas_Coluna2")');
  });
});
