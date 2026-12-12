/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');

const openApiPath = path.resolve(__dirname, '../docs/openapi.json');
const outputPath = path.resolve(__dirname, '../sdk/schema.d.ts');
const openapi = JSON.parse(fs.readFileSync(openApiPath, 'utf8'));
const schemas = openapi.components && openapi.components.schemas ? openapi.components.schemas : {};

const refName = (ref) => ref.replace('#/components/schemas/', '').split('/').pop();

const literal = (value) => JSON.stringify(value);

const propertyName = (name) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : literal(name));

const docComment = (description, indent) => {
  if (!description) return '';
  return `${indent}/** ${String(description).replace(/\*\//g, '* /')} */\n`;
};

const tsType = (schema, indent = '') => {
  if (!schema) return 'unknown';
  if (schema.$ref) return refName(schema.$ref);

  if (schema.oneOf || schema.anyOf) {
    return `(${(schema.oneOf || schema.anyOf).map((part) => tsType(part, indent)).join(' | ')})`;
  }
  if (schema.allOf) {
    return schema.allOf.map((part) => tsType(part, indent)).join(' & ');
  }
  if (schema.enum) {
    return schema.enum.map((value) => literal(value)).join(' | ');
  }

  let type;
  if (Array.isArray(schema.type)) {
    type = schema.type.map((entry) => tsType({ ...schema, type: entry, nullable: false }, indent)).join(' | ');
  } else if (schema.type === 'array') {
    type = `${tsType(schema.items, indent)}[]`;
  } else if (schema.type === 'object' || schema.properties || schema.additionalProperties) {
    if (schema.properties) {
      const required = new Set(schema.required || []);
      const lines = Object.entries(schema.properties).map(([name, property]) => {
        const optional = required.has(name) ? '' : '?';
        const comment = docComment(property.description, `${indent}  `);
        return `${comment}${indent}  ${propertyName(name)}${optional}: ${tsType(property, `${indent}  `)};`;
      });
      type = lines.length ? `{\n${lines.join('\n')}\n${indent}}` : 'Record<string, unknown>';
    } else if (schema.additionalProperties && schema.additionalProperties !== true) {
      type = `Record<string, ${tsType(schema.additionalProperties, indent)}>`;
    } else {
      type = 'Record<string, unknown>';
    }
  } else if (schema.type === 'integer' || schema.type === 'number') {
    type = 'number';
  } else if (schema.type === 'boolean') {
    type = 'boolean';
  } else if (schema.type === 'string') {
    type = 'string';
  } else {
    type = 'unknown';
  }

  return schema.nullable && !type.includes('null') ? `${type} | null` : type;
};

const lines = [
  '// Generated from docs/openapi.json by scripts/generate-sdk.js.',
  '// Run `yarn openapi:generate && yarn sdk:generate` after changing routes or docs.',
  '/* eslint-disable */',
  '',
];

Object.entries(schemas).forEach(([name, schema]) => {
  lines.push(`export interface ${name} ${tsType(schema)}`);
  lines.push('');
});

fs.writeFileSync(outputPath, `${lines.join('\n')}\n`);
console.log(`Wrote ${outputPath}`);
