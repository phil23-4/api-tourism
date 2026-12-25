const crypto = require('crypto');
const logger = require('../config/logger');
const notificationService = require('./notification.service');

const EMAIL_FINGERPRINT_SALT = 'zim-tourism-auth-email-fingerprint-v1';
const tokenFingerprint = (token) => crypto.scryptSync(String(token), EMAIL_FINGERPRINT_SALT, 32).toString('hex');

const enqueueAuthEmail = async ({ type, recipient, payload, user = null, dedupeKey }) => {
  const notification = await notificationService.enqueueGenericNotification({
    type,
    channel: 'email',
    recipient,
    template: type,
    payload,
    user,
    dedupeKey,
    respectPreferences: false,
  });
  // Auth mail is time-sensitive: the verification link starts ageing as soon
  // as it is generated. Deliver immediately after the durable outbox write so
  // the recipient does not wait for the next scheduled worker tick. A failed
  // attempt is already persisted as pending and the worker retries it with the
  // usual backoff, so this must never fail the caller's auth request.
  if (notification && notification.status === 'pending') {
    try {
      await notificationService.deliverNow(notification._id);
    } catch (error) {
      logger.warn(`Immediate delivery failed for notification ${notification._id}; the outbox worker will retry`, {
        error: error.message,
      });
    }
  }
  return notification;
};

const enqueueVerificationEmail = ({ email, token, userId = null, dedupeKey }) =>
  enqueueAuthEmail({
    type: 'auth.verify_email',
    recipient: email,
    payload: { token },
    user: userId,
    dedupeKey: dedupeKey || `auth:verify-email:${tokenFingerprint(token)}`,
  });

const enqueuePasswordResetEmail = ({ email, token, userId = null, dedupeKey }) =>
  enqueueAuthEmail({
    type: 'auth.password_reset',
    recipient: email,
    payload: { token },
    user: userId,
    dedupeKey: dedupeKey || `auth:password-reset:${tokenFingerprint(token)}`,
  });

const enqueueAccountExistsEmail = ({ email, token, userId = null }) =>
  enqueueAuthEmail({
    type: 'auth.account_exists',
    recipient: email,
    payload: { token },
    user: userId,
    dedupeKey: `auth:account-exists:${tokenFingerprint(token)}`,
  });

const enqueueAccountRestoreEmail = ({ email, token, userId = null }) =>
  enqueueAuthEmail({
    type: 'auth.account_restore',
    recipient: email,
    payload: { token },
    user: userId,
    dedupeKey: `auth:account-restore:${tokenFingerprint(token)}`,
  });

const enqueueEmailChangeVerificationEmail = ({ email, token, userId = null }) =>
  enqueueAuthEmail({
    type: 'auth.email_change_verification',
    recipient: email,
    payload: { token },
    user: userId,
    dedupeKey: `auth:email-change-verification:${tokenFingerprint(token)}`,
  });

const enqueueEmailChangeNoticeEmail = ({ email, pendingEmail, userId = null, dedupeKey }) =>
  enqueueAuthEmail({
    type: 'auth.email_change_notice',
    recipient: email,
    payload: { pendingEmail },
    user: userId,
    dedupeKey: dedupeKey || `auth:email-change-notice:${tokenFingerprint(pendingEmail)}`,
  });

module.exports = {
  enqueueVerificationEmail,
  enqueuePasswordResetEmail,
  enqueueAccountExistsEmail,
  enqueueAccountRestoreEmail,
  enqueueEmailChangeVerificationEmail,
  enqueueEmailChangeNoticeEmail,
  tokenFingerprint,
};
