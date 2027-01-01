/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '../../..');
const configSource = fs.readFileSync(path.join(repoRoot, 'src/config/config.js'), 'utf8');
const docs = fs.readFileSync(path.join(repoRoot, 'docs/CONFIGURATION.md'), 'utf8');

const schemaStart = configSource.indexOf('const envVarsSchema');
const schemaEnd = configSource.indexOf('.unknown()', schemaStart);
const schemaBlock = configSource.slice(schemaStart, schemaEnd);
const schemaKeys = [...new Set([...schemaBlock.matchAll(/^ {4}([A-Z0-9_]+): Joi/gm)].map((match) => match[1]))];

const templateKeys = (relativePath) => {
  const source = fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
  return [...new Set([...source.matchAll(/^(?:#\s*)?([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]))];
};

describe('configuration documentation and templates stay aligned with the config schema', () => {
  test('the reviewed production template is the single production source and no stale duplicate exists', () => {
    expect(fs.existsSync(path.join(repoRoot, '.env.production.example'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, 'deploy/production.env.example'))).toBe(true);
    expect(docs).toContain('deploy/production.env.example');
    expect(docs).toMatch(/Production \*\*does not read any repository `\.env` file\*\*/);
  });

  test('every schema variable is documented in the configuration tables', () => {
    expect(schemaKeys.length).toBeGreaterThan(100);
    const missing = schemaKeys.filter((key) => !docs.includes(`| \`${key}\` |`));
    expect(missing).toEqual([]);
  });

  test('both environment templates only use documented variables', () => {
    const documented = new Set([...docs.matchAll(/^\| `([A-Z0-9_]+)` \|/gm)].map((match) => match[1]));
    const localKeys = templateKeys('.env.example');
    const productionKeys = templateKeys('deploy/production.env.example');
    expect(localKeys.length).toBeGreaterThan(100);
    expect(productionKeys.length).toBeGreaterThan(50);
    const undocumented = [...new Set([...localKeys, ...productionKeys])].filter((key) => !documented.has(key));
    expect(undocumented).toEqual([]);
  });

  test('the production template uses only variables known to the config schema', () => {
    const schema = new Set(schemaKeys);
    const unknown = templateKeys('deploy/production.env.example').filter((key) => !schema.has(key));
    expect(unknown).toEqual([]);
  });
});
