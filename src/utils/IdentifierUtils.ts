/**
 * Helpers to emit database identifiers safely inside generated JavaScript/TypeScript.
 *
 * Databases allow column names that are not valid JS identifiers (`Coluna 2`,
 * `valor-c`, `2abc`). Those names must be quoted when used as object keys or
 * string literals, otherwise the generated file does not even parse.
 */

const JS_IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const PRISMA_IDENTIFIER_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

export type IdentifierStyle = 'javascript' | 'prisma';

export function isSafeIdentifier(name: string, style: IdentifierStyle = 'javascript'): boolean {
  return style === 'prisma'
    ? PRISMA_IDENTIFIER_PATTERN.test(name)
    : JS_IDENTIFIER_PATTERN.test(name);
}

/**
 * Escapes a value so it can be embedded inside a single-quoted JS string literal.
 */
export function escapeForSingleQuotes(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

/**
 * Emits a single-quoted JS string literal, escaping quotes, backslashes and newlines.
 */
export function formatStringLiteral(value: string): string {
  return `'${escapeForSingleQuotes(value)}'`;
}

/**
 * Emits a double-quoted literal for non-JS dialects (Prisma schema).
 */
export function formatDoubleQuotedLiteral(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;
}

/**
 * Emits a list of single-quoted JS string literals, e.g. `['a','b']`.
 */
export function formatStringLiteralList(values: string[], separator = ','): string {
  return `[${values.map((value) => formatStringLiteral(value)).join(separator)}]`;
}

/**
 * Emits an object key: bare when the name is a valid identifier, quoted otherwise.
 * `Coluna 2` becomes `'Coluna 2'`, `Nome` stays `Nome`.
 */
export function formatObjectKey(name: string): string {
  return isSafeIdentifier(name) ? name : formatStringLiteral(name);
}

/**
 * Emits a bracketed SQL identifier (MSSQL style), escaping closing brackets.
 */
export function formatBracketedIdentifier(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`;
}

/**
 * Escapes a value for use inside a single-quoted SQL string literal.
 */
export function escapeForSqlString(value: string): string {
  return value.replaceAll("'", "''");
}

/**
 * Escapes a value for use inside a double-quoted SQL identifier.
 */
export function escapeForSqlIdentifier(value: string): string {
  return value.replaceAll('"', '""');
}

/**
 * Converts an arbitrary column name into a valid identifier by dropping the
 * characters that are not allowed and camel casing the remaining parts.
 */
export function sanitizeIdentifier(name: string, style: IdentifierStyle = 'javascript'): string {
  const parts = name.split(/[^A-Za-z0-9]+/).filter((part) => part.length > 0);

  const camelCased = parts
    .map((part, index) =>
      index === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase(),
    )
    .join('');

  if (camelCased.length === 0) {
    return style === 'prisma' ? 'field' : '_field';
  }

  if (style === 'prisma') {
    return PRISMA_IDENTIFIER_PATTERN.test(camelCased) ? camelCased : `field${camelCased}`;
  }

  return JS_IDENTIFIER_PATTERN.test(camelCased) ? camelCased : `_${camelCased}`;
}

/**
 * Maps every original name to a unique valid identifier, preserving the original
 * names that are already valid. Used when the generated code needs to reference
 * the columns by property/field name instead of by their database name.
 */
export function createIdentifierMap(
  names: string[],
  style: IdentifierStyle = 'javascript',
): Map<string, string> {
  const map = new Map<string, string>();
  const used = new Set<string>();

  for (const name of names) {
    if (map.has(name)) continue;

    let candidate = isSafeIdentifier(name, style) ? name : sanitizeIdentifier(name, style);
    let suffix = 2;

    while (used.has(candidate)) {
      candidate = `${candidate}_${suffix}`;
      suffix += 1;
    }

    used.add(candidate);
    map.set(name, candidate);
  }

  return map;
}
