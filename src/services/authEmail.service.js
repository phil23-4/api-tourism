const crypto = require('crypto');
const notificationService = require('./notification.service');

const EMAIL_FINGERPRINT_HMAC = 'zim-tourism-auth-email-fingerprint-v1';
const tokenFingerprint = (token) => crypto.createHmac('sha256', EMAIL_FINGERPRINT_HMAC).update(String(token)).digest('hex');

const enqueueAuthEmail = ({ type, recipient, payload, user = null, dedupeKey }) =>
  notificationService.enqueueGenericNotification({
    type,
    channel: 'email',
    recipient,
    template: type,
    payload,
    user,
    dedupeKey,
    respectPreferences: false,
  });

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
