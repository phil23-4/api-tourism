/* eslint-disable no-restricted-syntax, no-continue, no-param-reassign, security/detect-non-literal-fs-filename */
const fs = require('fs');
const path = require('path');

// Credentials injected by a managed secret store. Platforms can provide them
// directly as environment variables, or mount them as files (Docker/Kubernetes
// secrets). `_FILE` takes precedence for an explicit path; otherwise the
// lowercase secret name is read from SECRETS_DIR (default /run/secrets in
// production).
const SECRET_ENV_NAMES = [
  'MONGODB_URL',
  'MONGODB_ATLAS_URL',
  'BACKUP_MONGODB_URL',
  'BACKUP_STATUS_MONGODB_URL',
  'BACKUP_ENCRYPTION_KEY',
  'JWT_SECRET',
  'MFA_ENCRYPTION_KEY',
  'MFA_ENCRYPTION_PREVIOUS_KEYS',
  'SMTP_PASSWORD',
  'MAILTRAP_TOKEN',
  'CLOUD_API_KEY',
  'CLOUD_API_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'PAYNOW_INTEGRATION_ID',
  'PAYNOW_INTEGRATION_KEY',
  'TWILIO_AUTH_TOKEN',
  'WHATSAPP_ACCESS_TOKEN',
  'METRICS_TOKEN',
  'SENTRY_DSN',
];

const readSecretFile = (file, envName, { explicit }) => {
  if (!file) return null;
  try {
    const value = fs.readFileSync(file, 'utf8').trim();
    if (!value) {
      if (explicit) throw new Error(`Secret file for ${envName} is empty`);
      return null;
    }
    return value;
  } catch (error) {
    if (error.code === 'ENOENT' && !explicit) return null;
    if (error.code === 'ENOENT') throw new Error(`Secret file for ${envName} does not exist`);
    throw error;
  }
};

/**
 * Hydrate credentials from a managed secret-store mount without reading the
 * repository `.env`. Existing environment values win; `NAME_FILE` is an
 * explicit secret file, otherwise `SECRETS_DIR/name` is read.
 */
const loadRuntimeSecrets = ({ env = process.env, directory = env.SECRETS_DIR } = {}) => {
  const loaded = [];
  for (const envName of SECRET_ENV_NAMES) {
    if (env[envName] && String(env[envName]).trim()) continue;
    const explicitFile = env[`${envName}_FILE`];
    const file = explicitFile || (directory ? path.join(directory, envName.toLowerCase()) : null);
    const value = readSecretFile(file, envName, { explicit: Boolean(explicitFile) });
    if (value !== null) {
      env[envName] = value;
      loaded.push(envName);
    }
  }
  return loaded;
};

module.exports = { SECRET_ENV_NAMES, loadRuntimeSecrets };
