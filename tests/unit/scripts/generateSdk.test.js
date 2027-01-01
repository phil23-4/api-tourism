const fs = require('fs');
const path = require('path');
const {
  generateSchemaTypes,
  generateClientFile,
  generateIndexFile,
  collectOperations,
  paths,
} = require('../../../scripts/generate-sdk');

describe('SDK generator', () => {
  const openapi = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../docs/openapi.json'), 'utf8'));

  test('generates one unique method per operation with typed requests and responses', () => {
    const operations = collectOperations(openapi);
    expect(operations.length).toBeGreaterThan(200);
    expect(new Set(operations.map((operation) => operation.name)).size).toBe(operations.length);

    const client = generateClientFile(openapi);
    expect(client).toContain('export const createClient');
    expect(client).toContain('export class ApiClientError');
    expect(client).toContain('getTours: (args?: GetToursRequest): Promise<GetToursResponse>');
    expect(client).toContain('postAuthLogin: (args: PostAuthLoginRequest): Promise<PostAuthLoginResponse>');
    expect(client).toContain("mediaType: 'multipart'");
    expect(client).toContain('postDestinations: (args: PostDestinationsRequest)');
    expect(client).toContain('cover?: Blob;');
    expect(client).toContain('export type GetToursResponse');
  });

  test('committed SDK artifacts match the generated output', () => {
    expect(fs.readFileSync(paths.schema, 'utf8')).toBe(generateSchemaTypes(openapi));
    expect(fs.readFileSync(paths.client, 'utf8')).toBe(generateClientFile(openapi));
    expect(fs.readFileSync(paths.index, 'utf8')).toBe(generateIndexFile());
  });

  test('emits type aliases for non-object schemas and documents v2 envelopes', () => {
    const schema = generateSchemaTypes(openapi);
    expect(schema).toContain('export type Coordinates = number[];');
    expect(schema).toContain('export interface V2SuccessEnvelope');
    expect(schema).toContain('export interface V2ErrorEnvelope');
    expect(schema).toContain('export interface CursorPaginationMeta');
  });
});
