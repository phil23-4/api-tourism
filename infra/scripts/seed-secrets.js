#!/usr/bin/env node
/*
 * Seeds the staging Secrets Manager containers created by the CDK stack.
 *
 * The CloudFormation template only creates the secret *containers* with
 * CHANGE_ME placeholders, so no credential is ever committed or stored in the
 * template. This helper reads a local env file (copied from
 * deploy/production.env.example), generates the values that should be random,
 * and writes them with `aws secretsmanager put-secret-value`.
 *
 * Usage:
 *   node scripts/seed-secrets.js --env-file .env.staging \
 *     [--secret-id zim-tourism-staging/runtime] \
 *     [--region af-south-1] [--profile zim-tourism] \
 *     [--ghcr-user <github-user> --ghcr-token <read:packages token>]
 */
/* eslint-disable no-console, security/detect-non-literal-fs-filename */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const keys = require('../secret-keys.json');

const parseArgs = (argv) => {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const name = token.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      args[name] = 'true';
    } else {
      args[name] = next;
      index += 1;
    }
  }
  return args;
};

const parseEnvFile = (filePath) => {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Env file not found: ${filePath}. Copy deploy/production.env.example and fill it in.`);
  }
  const values = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
};

const randomHex = () => crypto.randomBytes(32).toString('hex');

const aws = (args, { region, profile }) => {
  const env = { ...process.env };
  if (region) env.AWS_REGION = region;
  if (profile) env.AWS_PROFILE = profile;
  return execFileSync('aws', args, { encoding: 'utf8', env }).trim();
};

const main = () => {
  const args = parseArgs(process.argv.slice(2));
  const envFile = path.resolve(args['env-file'] || path.join(__dirname, '..', '.env.staging'));
  const secretId = args['secret-id'] || 'zim-tourism-staging/runtime';
  const ghcrSecretId = args['ghcr-secret-id'] || 'zim-tourism-staging/ghcr';
  const region = args.region;
  const profile = args.profile;

  const fileValues = parseEnvFile(envFile);

  const generated = [];
  for (const name of keys.generatedSecretEnvNames) {
    if (!fileValues[name] || fileValues[name] === 'CHANGE_ME' || fileValues[name].startsWith('CHANGE_ME')) {
      fileValues[name] = randomHex();
      generated.push(name);
    }
  }

  const missing = keys.requiredSecretEnvNames.filter(
    (name) => !fileValues[name] || fileValues[name] === 'CHANGE_ME' || fileValues[name].startsWith('CHANGE_ME')
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing required values in ${envFile}: ${missing.join(', ')}. Set them before seeding (MONGODB_URL must point at the staging Atlas cluster).`
    );
  }

  const payload = {};
  for (const name of keys.secretEnvNames) {
    const value = fileValues[name];
    if (value !== undefined && !value.startsWith('CHANGE_ME')) {
      payload[name] = value;
    } else {
      payload[name] = '';
    }
  }

  aws(
    [
      'secretsmanager',
      'put-secret-value',
      '--secret-id',
      secretId,
      '--secret-string',
      JSON.stringify(payload),
      '--output',
      'json',
    ],
    { region, profile }
  );
  console.log(`Seeded ${secretId}: ${Object.keys(payload).length} keys (generated: ${generated.length || 'none'}).`);

  if (args['ghcr-user'] && args['ghcr-token']) {
    aws(
      [
        'secretsmanager',
        'put-secret-value',
        '--secret-id',
        ghcrSecretId,
        '--secret-string',
        JSON.stringify({ username: args['ghcr-user'], password: args['ghcr-token'] }),
        '--output',
        'json',
      ],
      { region, profile }
    );
    console.log(`Seeded ${ghcrSecretId} GHCR pull credentials.`);
  } else {
    console.log('Skipped GHCR credentials: pass --ghcr-user and --ghcr-token if the package is private.');
  }
};

try {
  main();
} catch (error) {
  console.error(`seed-secrets failed: ${error.message}`);
  process.exit(1);
}
