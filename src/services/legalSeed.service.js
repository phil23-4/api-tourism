/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const path = require('path');
const { isLegalDocumentKind, LEGAL_DOCUMENT_VERSION_PATTERN } = require('../config/legal');

const DEFAULT_LEGAL_SEED_DIR = path.resolve(__dirname, '../../docs/legal');

const resolveSeedFile = (docsDir, file) => {
  const root = path.resolve(docsDir);
  const resolved = path.resolve(root, file);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Legal seed file escapes docs/legal: ${file}`);
  }
  return resolved;
};

/**
 * Load and validate the version-controlled legal seed manifest and Markdown
 * bodies. No database access happens here, so scripts and tests can inspect
 * the seed content independently.
 */
const loadLegalSeedDocuments = ({ docsDir = DEFAULT_LEGAL_SEED_DIR } = {}) => {
  const root = path.resolve(docsDir);
  const manifestPath = path.join(root, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest || !Array.isArray(manifest.documents)) {
    throw new Error('docs/legal/manifest.json must contain a documents array');
  }

  const seen = new Set();
  return manifest.documents.map((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Legal seed manifest entry ${index} must be an object`);
    }
    const { kind, version, effectiveAt, file } = entry;
    if (!isLegalDocumentKind(kind)) {
      throw new Error(`Legal seed manifest entry ${index} has unknown kind: ${kind}`);
    }
    if (typeof version !== 'string' || !LEGAL_DOCUMENT_VERSION_PATTERN.test(version)) {
      throw new Error(`Legal seed manifest entry ${index} has an invalid version`);
    }
    if (typeof file !== 'string' || !file.endsWith('.md')) {
      throw new Error(`Legal seed manifest entry ${index} must reference a .md file`);
    }
    const effectiveDate = new Date(effectiveAt);
    if (Number.isNaN(effectiveDate.getTime())) {
      throw new Error(`Legal seed manifest entry ${index} has an invalid effectiveAt`);
    }
    const key = `${kind}:${version}`;
    if (seen.has(key)) {
      throw new Error(`Legal seed manifest contains a duplicate entry for ${key}`);
    }
    seen.add(key);

    const bodyMarkdown = fs.readFileSync(resolveSeedFile(root, file), 'utf8');
    if (!bodyMarkdown.trim()) {
      throw new Error(`Legal seed file is empty: ${file}`);
    }
    return { kind, version, effectiveAt: effectiveDate, file, bodyMarkdown };
  });
};

module.exports = { DEFAULT_LEGAL_SEED_DIR, loadLegalSeedDocuments };
