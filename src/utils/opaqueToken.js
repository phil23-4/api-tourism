const crypto = require('crypto');

const createOpaqueToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

const hashOpaqueToken = (token) =>
  crypto
    .createHash('sha256')
    .update(String(token || ''))
    .digest('hex');

module.exports = { createOpaqueToken, hashOpaqueToken };
