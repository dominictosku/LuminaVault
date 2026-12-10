#!/usr/bin/env node
/**
 * Generates TypeScript API schemas from the backend's committed OpenAPI 3.1 contract
 * (`openapi/v1.json`) into `LuminaVault-Frontend/src/app/core/models/api.generated.ts`.
 *
 * Zero external dependencies — runs completely offline in Node 22+.
 *
 * Usage:
 *   node scripts/generate-api-types.mjs          # write generated file
 *   node scripts/generate-api-types.mjs --check  # fail with exit 1 if stale
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPEC_PATH = path.join(ROOT, 'openapi', 'v1.json');
const OUT_PATH = path.join(ROOT, 'LuminaVault-Frontend', 'src', 'app', 'core', 'models', 'api.generated.ts');

const NUMERIC_FORMATS = new Set(['int32', 'int64', 'double', 'float', 'decimal']);

function refName(ref) {
  const prefix = '#/components/schemas/';
  if (!ref.startsWith(prefix)) {
    throw new Error(`Unsupported $ref: ${ref}`);
  }
  return ref.slice(prefix.length);
}

function schemaToTs(schema, indent = 0) {
  if (!schema || typeof schema !== 'object') return 'unknown';
  if (schema.$ref) return refName(schema.$ref);

  if (Array.isArray(schema.enum)) {
    return schema.enum.map(v => JSON.stringify(v)).join(' | ');
  }

  if (Array.isArray(schema.anyOf)) {
    return uniqueJoin(schema.anyOf.map(s => schemaToTs(s, indent)), ' | ');
  }
  if (Array.isArray(schema.oneOf)) {
    return uniqueJoin(schema.oneOf.map(s => schemaToTs(s, indent)), ' | ');
  }
  if (Array.isArray(schema.allOf)) {
    return uniqueJoin(schema.allOf.map(s => schemaToTs(s, indent)), ' & ');
  }

  const rawTypes = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (rawTypes.length === 1 && rawTypes[0] === 'null') {
    return 'null';
  }
  const nullable = rawTypes.includes('null') || schema.nullable === true;
  const nonNullTypes = rawTypes.filter(t => t !== 'null');

  // ASP.NET Core 10 emits `type: ["integer"|"number", "string"]` with a numeric format
  // because web defaults allow reading JSON numbers from strings. On the wire, numbers
  // are serialized as JSON numbers, so map these cleanly to TS `number`.
  let baseType;
  if (
    (nonNullTypes.includes('integer') || nonNullTypes.includes('number')) &&
    (nonNullTypes.every(t => t === 'integer' || t === 'number' || t === 'string')) &&
    (NUMERIC_FORMATS.has(schema.format) || schema.pattern?.startsWith('^-?'))
  ) {
    baseType = 'number';
  } else if (nonNullTypes.length === 1) {
    const t = nonNullTypes[0];
    if (t === 'integer' || t === 'number') {
      baseType = 'number';
    } else if (t === 'string') {
      baseType = schema.format === 'binary' ? 'Blob' : 'string';
    } else if (t === 'boolean') {
      baseType = 'boolean';
    } else if (t === 'array') {
      const itemType = schemaToTs(schema.items, indent);
      baseType = itemType.includes(' | ') || itemType.includes(' & ') ? `(${itemType})[]` : `${itemType}[]`;
    } else if (t === 'object') {
      baseType = objectToTs(schema, indent);
    } else {
      baseType = 'unknown';
    }
  } else if (nonNullTypes.length > 1) {
    baseType = uniqueJoin(nonNullTypes.map(t => schemaToTs({ ...schema, type: t }, indent)), ' | ');
  } else if (schema.properties || schema.additionalProperties) {
    baseType = objectToTs(schema, indent);
  } else {
    baseType = 'unknown';
  }

  return nullable && !baseType.split(' | ').includes('null') ? `${baseType} | null` : baseType;
}

function isNullable(schema) {
  if (!schema || typeof schema !== 'object') return false;
  const rawTypes = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (rawTypes.includes('null') || schema.nullable === true) return true;
  const union = schema.oneOf ?? schema.anyOf;
  return Array.isArray(union) && union.some(isNullable);
}

function objectToTs(schema, indent, optionalNullable = false) {
  const props = schema.properties ?? {};
  const propKeys = Object.keys(props);
  if (propKeys.length === 0) {
    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      return `Record<string, ${schemaToTs(schema.additionalProperties, indent)}>`;
    }
    return 'Record<string, unknown>';
  }
  const required = new Set(schema.required ?? []);
  const pad = ' '.repeat(indent + 2);
  const closePad = ' '.repeat(indent);
  const lines = propKeys.map(key => {
    const propSchema = props[key];
    const tsType = schemaToTs(propSchema, indent + 2);
    const isOptional = !required.has(key) || (optionalNullable && isNullable(propSchema));
    const safeKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
    return `${pad}${safeKey}${isOptional ? '?' : ''}: ${tsType};`;
  });
  return `{\n${lines.join('\n')}\n${closePad}}`;
}

function uniqueJoin(items, sep) {
  return [...new Set(items)].join(sep);
}

function generate(spec) {
  const schemas = spec.components?.schemas ?? {};
  const names = Object.keys(schemas)
    .filter(name => name !== 'IFormFile')
    .sort((a, b) => a.localeCompare(b));

  const lines = [
    '// AUTO-GENERATED from openapi/v1.json by scripts/generate-api-types.mjs.',
    '// Do not edit by hand — update backend DTOs, refresh openapi/v1.json with',
    '// `LUMINA_WRITE_OPENAPI=1 dotnet test --filter OpenApiContractTests`,',
    '// and run `node scripts/generate-api-types.mjs`.',
    '',
  ];

  for (const name of names) {
    const schema = schemas[name];
    const isInput = name.endsWith('Input') || name.endsWith('Request');
    if (Array.isArray(schema.enum)) {
      lines.push(`export type ${name} = ${schemaToTs(schema)};`, '');
    } else if (schema.type === 'object' && schema.properties && Object.keys(schema.properties).length > 0) {
      lines.push(`export interface ${name} ${objectToTs(schema, 0, isInput)}`, '');
    } else {
      lines.push(`export type ${name} = ${schemaToTs(schema)};`, '');
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}

const checkMode = process.argv.includes('--check');
const spec = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
const rendered = generate(spec);

if (checkMode) {
  const current = fs.existsSync(OUT_PATH) ? fs.readFileSync(OUT_PATH, 'utf8').replace(/\r\n/g, '\n') : '';
  if (current !== rendered) {
    console.error('Generated API types are out of date. Run: node scripts/generate-api-types.mjs');
    process.exit(1);
  }
  console.log(`API types up to date (${Object.keys(spec.components?.schemas ?? {}).length - 1} schemas).`);
} else {
  fs.writeFileSync(OUT_PATH, rendered, 'utf8');
  console.log(`Generated ${path.relative(ROOT, OUT_PATH)} (${Object.keys(spec.components?.schemas ?? {}).length - 1} schemas).`);
}
