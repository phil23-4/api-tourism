/* eslint-disable no-console, no-await-in-loop, no-restricted-syntax */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { MfaCredential } = require('../src/models');
const { encryptSecret, decryptSecret, secretNeedsReencryption } = require('../src/utils/secretBox');
const { getCurrentMfaKey } = require('../src/utils/mfaKeys');

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMS,
  });
  try {
    const credentials = await MfaCredential.find().select('+secret +pendingSecret +recoveryCodeHashes').lean();
    const currentId = getCurrentMfaKey().id;
    let secretsRotated = 0;
    let credentialsUpdated = 0;
    let legacyRecoveryCredentialCount = 0;
    let recoveryHashesNotCurrent = 0;

    for (const credential of credentials) {
      const set = {};
      if (credential.secret && secretNeedsReencryption(credential.secret)) {
        set.secret = encryptSecret(decryptSecret(credential.secret));
        secretsRotated += 1;
      }
      if (credential.pendingSecret && secretNeedsReencryption(credential.pendingSecret)) {
        set.pendingSecret = encryptSecret(decryptSecret(credential.pendingSecret));
        secretsRotated += 1;
      }
      if (Object.keys(set).length) {
        await MfaCredential.updateOne({ _id: credential._id }, { $set: set });
        credentialsUpdated += 1;
      }
      const hashes = credential.recoveryCodeHashes || [];
      const oldHashes = hashes.filter((hash) => !String(hash).startsWith(`${currentId}:`));
      if (oldHashes.length) {
        legacyRecoveryCredentialCount += 1;
        recoveryHashesNotCurrent += oldHashes.length;
      }
    }

    console.log(
      JSON.stringify(
        {
          credentialsChecked: credentials.length,
          credentialsUpdated,
          secretsRotated,
          recoveryCredentialsStillOnOldKeys: legacyRecoveryCredentialCount,
          recoveryHashesStillOnOldKeys: recoveryHashesNotCurrent,
          recoveryNote:
            'Recovery-code hashes are one-way and remain verifiable while their key id stays in MFA_ENCRYPTION_PREVIOUS_KEYS. Ask those users to regenerate recovery codes before removing the old key.',
        },
        null,
        2
      )
    );
  } catch (error) {
    logger.error('MFA encryption rotation failed', { stack: error.stack });
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('MFA encryption rotation failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
