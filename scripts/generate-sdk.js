/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');

const refName = (ref) => ref.replace('#/components/schemas/', '').split('/').pop();

const literal = (value) => JSON.stringify(value);

const propertyName = (name) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : literal(name));

const docComment = (description, indent) => {
  if (!description) return '';
  return `${indent}/** ${String(description).replace(/\*\//g, '* /')} */\n`;
};

const tsType = (schema, indent = '', options = {}) => {
  if (!schema) return 'unknown';
  if (schema.$ref) return `${options.refPrefix || ''}${refName(schema.$ref)}`;
  if (schema.format === 'binary' && options.binaryType) return options.binaryType;

  if (schema.oneOf || schema.anyOf) {
    return `(${(schema.oneOf || schema.anyOf).map((part) => tsType(part, indent, options)).join(' | ')})`;
  }
  if (schema.allOf) {
    return schema.allOf.map((part) => tsType(part, indent, options)).join(' & ');
  }
  if (schema.enum) {
    return schema.enum.map((value) => literal(value)).join(' | ');
  }

  let type;
  if (Array.isArray(schema.type)) {
    type = schema.type.map((entry) => tsType({ ...schema, type: entry, nullable: false }, indent, options)).join(' | ');
  } else if (schema.type === 'array') {
    type = `${tsType(schema.items, indent, options)}[]`;
  } else if (schema.type === 'object' || schema.properties || schema.additionalProperties) {
    if (schema.properties) {
      const required = new Set(schema.required || []);
      const lines = Object.entries(schema.properties).map(([name, property]) => {
        const optional = required.has(name) ? '' : '?';
        const comment = docComment(property.description, `${indent}  `);
        return `${comment}${indent}  ${propertyName(name)}${optional}: ${tsType(property, `${indent}  `, options)};`;
      });
      type = lines.length ? `{\n${lines.join('\n')}\n${indent}}` : 'Record<string, unknown>';
    } else if (schema.additionalProperties && schema.additionalProperties !== true) {
      type = `Record<string, ${tsType(schema.additionalProperties, indent, options)}>`;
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

const generateSchemaTypes = (openapi) => {
  const schemas = openapi.components && openapi.components.schemas ? openapi.components.schemas : {};
  const lines = [
    '// Generated from docs/openapi.json by scripts/generate-sdk.js.',
    '// Run `yarn openapi:generate && yarn sdk:generate` after changing routes or docs.',
    '/* eslint-disable */',
    '',
  ];

  Object.entries(schemas).forEach(([name, schema]) => {
    const canBeInterface =
      !schema.$ref &&
      !schema.enum &&
      !schema.oneOf &&
      !schema.anyOf &&
      !schema.allOf &&
      !Array.isArray(schema.type) &&
      Boolean(schema.properties);
    lines.push(canBeInterface ? `export interface ${name} ${tsType(schema)}` : `export type ${name} = ${tsType(schema)};`);
    lines.push('');
  });

  return `${lines.join('\n')}\n`;
};

const resolvePointer = (document, ref) => {
  if (!ref || !ref.startsWith('#/')) return undefined;
  return ref
    .split('/')
    .slice(1)
    .reduce(
      (current, part) =>
        current === undefined || current === null ? undefined : current[part.replace(/~1/g, '/').replace(/~0/g, '~')],
      document
    );
};

const resolveObject = (document, value) => (value && value.$ref ? resolvePointer(document, value.$ref) || value : value);

const pascalCase = (token) =>
  token
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');

const methodNameFor = (method, endpointPath) => {
  let name = method.toLowerCase();
  endpointPath
    .split('/')
    .filter(Boolean)
    .forEach((segment) => {
      const parameter = segment.match(/^\{(.+)\}$/);
      name += parameter ? `By${pascalCase(parameter[1])}` : pascalCase(segment);
    });
  return name;
};

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

const collectOperations = (openapi) => {
  const operations = [];
  const baseCounts = {};
  Object.entries(openapi.paths || {}).forEach(([endpointPath, pathItem]) => {
    if (!pathItem) return;
    HTTP_METHODS.forEach((method) => {
      const operation = pathItem[method];
      if (!operation) return;
      const baseName = operation.operationId || methodNameFor(method, endpointPath);
      baseCounts[baseName] = (baseCounts[baseName] || 0) + 1;
      operations.push({ endpointPath, pathItem, method, operation, baseName });
    });
  });

  const used = new Set();
  const seenPerBase = {};
  return operations.map((entry) => {
    let name = entry.baseName;
    if (used.has(name)) {
      seenPerBase[entry.baseName] = (seenPerBase[entry.baseName] || 1) + 1;
      name = `${entry.baseName}${seenPerBase[entry.baseName]}`;
      while (used.has(name)) {
        seenPerBase[entry.baseName] += 1;
        name = `${entry.baseName}${seenPerBase[entry.baseName]}`;
      }
    }
    used.add(name);
    return { ...entry, name };
  });
};

const resolveParameters = (openapi, pathItem, operation) => {
  const byKey = new Map();
  [...(pathItem.parameters || []), ...(operation.parameters || [])].forEach((raw) => {
    const parameter = resolveObject(openapi, raw);
    if (!parameter || !parameter.in || !parameter.name) return;
    byKey.set(`${parameter.in}:${parameter.name}`, parameter);
  });
  return [...byKey.values()];
};

const paramSchema = (parameter) => {
  if (parameter.schema) return parameter.schema;
  if (parameter.content && parameter.content['application/json']) {
    return parameter.content['application/json'].schema || { type: 'string' };
  }
  return { type: 'string' };
};

const requestBodyInfo = (openapi, operation) => {
  const requestBody = operation.requestBody ? resolveObject(openapi, operation.requestBody) : null;
  if (!requestBody || !requestBody.content) return null;
  const { content } = requestBody;
  let contentType = 'application/json';
  let mediaType = 'json';
  if (!content['application/json']) {
    if (content['multipart/form-data']) {
      contentType = 'multipart/form-data';
      mediaType = 'multipart';
    } else if (content['application/x-www-form-urlencoded']) {
      contentType = 'application/x-www-form-urlencoded';
      mediaType = 'form';
    } else {
      [contentType] = Object.keys(content);
      mediaType = 'json';
    }
  }
  const media = content[contentType] || {};
  return {
    mediaType,
    required: Boolean(requestBody.required),
    schema: media.schema || {},
  };
};

const responseTypeInfo = (openapi, operation) => {
  const responses = operation.responses || {};
  const codes = Object.keys(responses)
    .filter((code) => /^2\d\d$/.test(code))
    .sort((a, b) => Number(a) - Number(b));
  if (!codes.length) return { type: 'unknown', mediaType: null };

  const resolved = codes
    .map((code) => {
      const response = resolveObject(openapi, responses[code]);
      if (!response) return null;
      const content = response.content || {};
      if (content['application/json'] && content['application/json'].schema) {
        return {
          type: tsType(content['application/json'].schema, '  ', { refPrefix: 'Schema.' }),
          mediaType: 'application/json',
        };
      }
      const [firstType] = Object.keys(content);
      if (firstType && content[firstType] && content[firstType].schema) {
        return { type: tsType(content[firstType].schema, '  ', { refPrefix: 'Schema.' }), mediaType: firstType };
      }
      if (code === '204') return { type: 'void', mediaType: null };
      return null;
    })
    .filter(Boolean);
  return resolved[0] || { type: 'unknown', mediaType: null };
};

const buildRequestInterface = (openapi, entry, bodyInfo, typeBase) => {
  const parameters = resolveParameters(openapi, entry.pathItem, entry.operation);
  const groups = [];
  const makeGroup = (location, key, alwaysRequired) => {
    const params = parameters.filter((parameter) => parameter.in === location);
    if (!params.length) return;
    const properties = {};
    const required = [];
    params.forEach((parameter) => {
      properties[parameter.name] = paramSchema(parameter);
      if (alwaysRequired || parameter.required === true) required.push(parameter.name);
    });
    groups.push({
      key,
      required: alwaysRequired || required.length > 0,
      schema: { type: 'object', properties, ...(required.length ? { required } : {}) },
    });
  };

  makeGroup('path', 'path', true);
  makeGroup('query', 'query', false);
  makeGroup('header', 'headers', false);

  if (!groups.length && !bodyInfo) return { lines: [], hasRequired: false, hasArgs: false };

  const options = { refPrefix: 'Schema.', binaryType: bodyInfo && bodyInfo.mediaType === 'multipart' ? 'Blob' : undefined };
  const lines = [`export interface ${typeBase}Request {`];
  groups.forEach((group) => {
    lines.push(`  ${group.key}${group.required ? '' : '?'}: ${tsType(group.schema, '  ', options)};`);
  });
  if (bodyInfo) {
    lines.push(
      `  body${bodyInfo.required ? '' : '?'}: ${tsType(bodyInfo.schema, '  ', {
        refPrefix: 'Schema.',
        binaryType: bodyInfo.mediaType === 'multipart' ? 'Blob' : undefined,
      })};`
    );
  }
  lines.push('}');
  return {
    lines,
    hasRequired: groups.some((group) => group.required) || Boolean(bodyInfo && bodyInfo.required),
    hasArgs: true,
  };
};

const runtimeLines = (defaultBaseUrl) => [
  "import type * as Schema from './schema';",
  '',
  `export const DEFAULT_BASE_URL = ${literal(defaultBaseUrl)};`,
  '',
  "export type RequestMediaType = 'json' | 'multipart' | 'form';",
  '',
  'export interface RequestArgs {',
  '  path?: Record<string, unknown>;',
  '  query?: Record<string, unknown>;',
  '  headers?: Record<string, string | undefined>;',
  '  body?: unknown;',
  '  mediaType?: RequestMediaType;',
  '}',
  '',
  'export interface ApiClientOptions {',
  '  baseUrl?: string;',
  '  fetch?: typeof fetch;',
  '  headers?: Record<string, string>;',
  '  accessToken?: string | (() => string | undefined | Promise<string | undefined>);',
  '}',
  '',
  'export interface ApiClientErrorInit {',
  '  code: string;',
  '  message: string;',
  '  details?: unknown;',
  '  body?: unknown;',
  '}',
  '',
  'export class ApiClientError extends Error {',
  '  readonly status: number;',
  '  readonly code: string;',
  '  readonly details?: unknown;',
  '  readonly body?: unknown;',
  '',
  '  constructor(status: number, init: ApiClientErrorInit) {',
  '    super(init.message);',
  "    this.name = 'ApiClientError';",
  '    this.status = status;',
  '    this.code = init.code;',
  '    this.details = init.details;',
  '    this.body = init.body;',
  '  }',
  '}',
  '',
  'const queryEntries = (value: unknown, prefix: string, entries: string[]): void => {',
  '  if (value === undefined || value === null) return;',
  '  if (Array.isArray(value)) {',
  "    value.forEach((item) => queryEntries(item, prefix + '[]', entries));",
  '    return;',
  '  }',
  '  if (value instanceof Date) {',
  "    entries.push(encodeURIComponent(prefix) + '=' + encodeURIComponent(value.toISOString()));",
  '    return;',
  '  }',
  "  if (typeof value === 'object') {",
  '    Object.entries(value as Record<string, unknown>).forEach(([key, nested]) => {',
  "      queryEntries(nested, prefix + '[' + key + ']', entries);",
  '    });',
  '    return;',
  '  }',
  "  entries.push(encodeURIComponent(prefix) + '=' + encodeURIComponent(String(value)));",
  '};',
  '',
  'const buildQuery = (query?: Record<string, unknown>): string => {',
  "  if (!query) return '';",
  '  const entries: string[] = [];',
  '  Object.entries(query).forEach(([key, value]) => queryEntries(value, key, entries));',
  "  return entries.join('&');",
  '};',
  '',
  'const serializeBody = (',
  '  body: unknown,',
  '  mediaType: RequestMediaType',
  '): { body: BodyInit; contentType: string } | null => {',
  '  if (body === undefined) return null;',
  "  if (mediaType === 'multipart') {",
  '    const form = new FormData();',
  '    const appendValue = (key: string, value: unknown): void => {',
  '      if (value === undefined || value === null) return;',
  '      if (Array.isArray(value)) {',
  '        value.forEach((item) => appendValue(key, item));',
  '        return;',
  '      }',
  "      if (typeof value === 'object' && !(value instanceof Blob)) {",
  '        form.append(key, JSON.stringify(value));',
  '        return;',
  '      }',
  '      if (value instanceof Blob) form.append(key, value);',
  '      else form.append(key, String(value));',
  '    };',
  '    Object.entries(body as Record<string, unknown>).forEach(([key, value]) => appendValue(key, value));',
  "    return { body: form, contentType: '' };",
  '  }',
  "  if (mediaType === 'form') {",
  '    const form = new URLSearchParams();',
  '    Object.entries(body as Record<string, unknown>).forEach(([key, value]) => {',
  '      if (value !== undefined && value !== null) form.append(key, String(value));',
  '    });',
  "    return { body: form, contentType: 'application/x-www-form-urlencoded' };",
  '  }',
  "  return { body: JSON.stringify(body), contentType: 'application/json' };",
  '};',
  '',
  'export const createClient = (options: ApiClientOptions = {}) => {',
  "  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\\/+$/, '');",
  '  const fetchImpl = options.fetch ?? globalThis.fetch;',
  "  if (typeof fetchImpl !== 'function') {",
  "    throw new Error('No fetch implementation available; pass options.fetch');",
  '  }',
  '',
  '  const resolveToken = async (): Promise<string | undefined> => {',
  '    const token = options.accessToken;',
  "    if (typeof token === 'function') return token();",
  '    return token;',
  '  };',
  '',
  '  const request = async <T>(method: string, path: string, args: RequestArgs = {}): Promise<T> => {',
  '    const resolvedPath = path.replace(/\\{([^}]+)\\}/g, (_match, name: string) => {',
  '      const value = args.path ? args.path[name] : undefined;',
  "      if (value === undefined || value === null || value === '') {",
  "        throw new Error('Missing required path parameter: ' + name);",
  '      }',
  '      return encodeURIComponent(String(value));',
  '    });',
  '    const query = buildQuery(args.query);',
  '    const headers: Record<string, string> = {',
  "      Accept: 'application/json, text/plain, */*',",
  '      ...(options.headers ?? {}),',
  '    };',
  '    Object.entries(args.headers ?? {}).forEach(([key, value]) => {',
  '      if (value !== undefined) headers[key] = value;',
  '    });',
  '    const token = await resolveToken();',
  "    if (token && !headers.Authorization) headers.Authorization = 'Bearer ' + token;",
  "    const serialized = serializeBody(args.body, args.mediaType ?? 'json');",
  '    let body: BodyInit | undefined;',
  '    if (serialized) {',
  '      body = serialized.body;',
  "      if (serialized.contentType && !headers['Content-Type'] && !headers['content-type']) {",
  "        headers['Content-Type'] = serialized.contentType;",
  '      }',
  '    }',
  "    const response = await fetchImpl(baseUrl + resolvedPath + (query ? '?' + query : ''), {",
  '      method,',
  '      headers,',
  '      body,',
  '    });',
  "    const contentType = response.headers.get('content-type') ?? '';",
  "    const text = response.status === 204 || response.status === 205 ? '' : await response.text();",
  '    let payload: unknown;',
  '    if (text) {',
  "      if (contentType.includes('json')) {",
  '        try {',
  '          payload = JSON.parse(text);',
  '        } catch (_error) {',
  '          payload = text;',
  '        }',
  '      } else {',
  '        payload = text;',
  '      }',
  '    }',
  '    if (!response.ok) {',
  "      const source = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};",
  '      const nested =',
  "        source.error && typeof source.error === 'object' ? (source.error as Record<string, unknown>) : {};",
  '      const fallbackMessage =',
  "        typeof payload === 'string' && payload",
  '          ? payload',
  "          : response.statusText || 'Request failed with status ' + String(response.status);",
  '      throw new ApiClientError(response.status, {',
  "        code: String(nested.code ?? source.errorCode ?? 'HTTP_' + String(response.status)),",
  '        message: String(nested.message ?? source.message ?? fallbackMessage),',
  '        details: nested.details ?? source.details,',
  '        body: payload,',
  '      });',
  '    }',
  '    return payload as T;',
  '  };',
  '',
  '  return {',
  '    request,',
];

const generateClientFile = (openapi) => {
  const servers = openapi.servers || [];
  const defaultBaseUrl = (servers[0] && servers[0].url) || '';
  const operations = collectOperations(openapi);
  const declarations = [];
  const methodLines = [];

  operations.forEach((entry) => {
    const typeBase = entry.name.charAt(0).toUpperCase() + entry.name.slice(1);
    const bodyInfo = requestBodyInfo(openapi, entry.operation);
    const request = buildRequestInterface(openapi, entry, bodyInfo, typeBase);
    const responseInfo = responseTypeInfo(openapi, entry.operation);

    declarations.push(...request.lines);
    if (request.lines.length) declarations.push('');
    declarations.push(`export type ${typeBase}Response = ${responseInfo.type};`);
    declarations.push('');

    const argsSignature = request.hasArgs ? `args${request.hasRequired ? '' : '?'}: ${typeBase}Request` : '';
    let call = `request<${typeBase}Response>('${entry.method.toUpperCase()}', '${entry.endpointPath}'${
      request.hasArgs ? ', args' : ''
    })`;
    if (bodyInfo && bodyInfo.mediaType !== 'json') {
      call = `request<${typeBase}Response>('${entry.method.toUpperCase()}', '${
        entry.endpointPath
      }', { ...(args ?? {}), mediaType: '${bodyInfo.mediaType}' })`;
    }
    methodLines.push(`    ${entry.name}: (${argsSignature}): Promise<${typeBase}Response> => ${call},`);
  });

  const lines = [
    '// Generated from docs/openapi.json by scripts/generate-sdk.js.',
    '// Run `yarn openapi:generate && yarn sdk:generate` after changing routes or docs.',
    '/* eslint-disable */',
    '',
    ...runtimeLines(defaultBaseUrl),
    ...methodLines,
    '  };',
    '};',
    '',
    'export type ApiClient = ReturnType<typeof createClient>;',
    '',
    ...declarations,
  ];

  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
};

const generateIndexFile = () =>
  ['// Generated by scripts/generate-sdk.js.', "export * from './client';", "export * from './schema';", ''].join('\n');

const paths = {
  openApi: path.resolve(__dirname, '../docs/openapi.json'),
  schema: path.resolve(__dirname, '../sdk/schema.d.ts'),
  client: path.resolve(__dirname, '../sdk/client.ts'),
  index: path.resolve(__dirname, '../sdk/index.ts'),
};

const main = () => {
  const openapi = JSON.parse(fs.readFileSync(paths.openApi, 'utf8'));
  fs.writeFileSync(paths.schema, generateSchemaTypes(openapi));
  console.log(`Wrote ${paths.schema}`);
  fs.writeFileSync(paths.client, generateClientFile(openapi));
  console.log(`Wrote ${paths.client}`);
  fs.writeFileSync(paths.index, generateIndexFile());
  console.log(`Wrote ${paths.index}`);
};

if (require.main === module) main();

module.exports = {
  tsType,
  generateSchemaTypes,
  generateClientFile,
  generateIndexFile,
  collectOperations,
  paths,
};
