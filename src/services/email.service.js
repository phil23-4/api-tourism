const nodemailer = require('nodemailer');
const config = require('../config/config');
const logger = require('../config/logger');

const captureOnlyHostPatterns = [/(^|\.)sandbox\.smtp\.mailtrap\.io$/i];
const placeholderFromPatterns = [/@(?:example\.(?:com|org|net)|test\.(?:com|org))$/i];

const isCaptureOnlySmtpHost = (host) => captureOnlyHostPatterns.some((pattern) => pattern.test(String(host || '')));

const isPlaceholderFromAddress = (from) => {
  const address = (String(from || '').match(/<([^>]+)>/) || [null, String(from || '')])[1];
  return placeholderFromPatterns.some((pattern) => pattern.test(address));
};

const transport = nodemailer.createTransport(config.email.smtp);
/* istanbul ignore next */
if (config.env !== 'test') {
  transport
    .verify()
    .then(() => logger.info('Connected to email server'))
    .catch(() => logger.warn('Unable to connect to email server. Make sure you have configured the SMTP options in .env'));
}

// A sandbox mailbox accepts and captures messages but never forwards them to
// the recipient; warn loudly so a capture-only host is not mistaken for a
// working production mail path.
if (config.env === 'production' && isCaptureOnlySmtpHost(config.email.smtp.host)) {
  logger.warn(
    'SMTP points at a capture-only Mailtrap sandbox. Messages are accepted but will not reach recipient mailboxes. ' +
      'Use a live SMTP host and a verified sender domain in production.'
  );
}
if (config.env === 'production' && isPlaceholderFromAddress(config.email.from)) {
  logger.warn(`EMAIL_FROM uses a placeholder domain (${config.email.from}); set a verified sender address.`);
}

/**
 * Send an email
 * @param {string} to
 * @param {string} subject
 * @param {string} text
 * @param {string} [html]
 * @returns {Promise}
 */
const sendEmail = async (to, subject, text, html) => {
  const msg = { from: config.email.from, to, subject, text };
  if (html) msg.html = html;
  await transport.sendMail(msg);
};

/**
 * Send reset password email
 * @param {string} to
 * @param {string} token
 * @returns {Promise}
 */
const sendResetPasswordEmail = async (to, token) => {
  const subject = 'Reset password';
  const resetPasswordUrl = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const text = `Dear user,
To reset your password, click on this link: ${resetPasswordUrl}
If you did not request any password resets, then ignore this email.`;
  await sendEmail(to, subject, text);
};

/**
 * Send account restore email
 * @param {string} to
 * @param {string} token
 * @returns {Promise}
 */
const sendAccountRestoreEmail = async (to, token) => {
  const subject = 'Restore your account';
  const restoreUrl = `${config.clientUrl}/restore-account?token=${token}`;
  const text = `Dear user,
To request restoration of your deleted account, click on this link: ${restoreUrl}
An administrator must approve the restoration. If you did not request this, ignore this email.`;
  await sendEmail(to, subject, text);
};

/**
 * Send verification email
 * @param {string} to
 * @param {string} token
 * @returns {Promise}
 */
const sendVerificationEmail = async (to, token) => {
  const subject = 'Email Verification';
  const verificationEmailUrl = `${config.clientUrl}/verify-email?token=${encodeURIComponent(token)}`;
  const text = `Dear user,
To verify your email, click on this link: ${verificationEmailUrl}
If you did not create an account, then ignore this email.`;
  await sendEmail(to, subject, text);
};

/**
 * Send the confirmation link for a pending email address to that new address.
 * @param {string} to - proposed new email address
 * @param {string} token
 * @returns {Promise}
 */
const sendEmailChangeVerificationEmail = async (to, token) => {
  const subject = 'Confirm your new email address';
  const confirmationUrl = `${config.clientUrl}/email-change/confirm?token=${encodeURIComponent(token)}`;
  const text = `Dear user,
To confirm this new email address for your account, click on this link: ${confirmationUrl}
If you did not request this change, ignore this email and your current login email will stay unchanged.`;
  await sendEmail(to, subject, text);
};

/**
 * Notify the current account email that a change has been requested. This
 * message deliberately contains no confirmation token.
 * @param {string} to - current email address
 * @param {string} pendingEmail - proposed new email address
 * @returns {Promise}
 */
const sendEmailChangeNoticeEmail = async (to, pendingEmail) => {
  const subject = 'Email change requested';
  const text = `Dear user,
A request was made to change the email address on your account to ${pendingEmail}.
The change will only take effect after the new address is verified. If you did not request this change, please reset your password and contact support.`;
  await sendEmail(to, subject, text);
};

/**
 * Tell the owner of an existing account that a registration was attempted.
 * The reset link gives someone who forgot they signed up a way back in without
 * revealing to the caller whether the address is registered.
 * @param {string} to
 * @param {string} token - reset password token
 * @returns {Promise}
 */
const sendAccountExistsEmail = async (to, token) => {
  const subject = 'You already have an account';
  const loginUrl = `${config.clientUrl}/login`;
  const resetPasswordUrl = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const text = `Dear user,
An account already exists for this email address.
Sign in: ${loginUrl}
If you forgot your password, reset it here: ${resetPasswordUrl}
If you did not try to create an account, you can ignore this email.`;
  await sendEmail(to, subject, text);
};

module.exports = {
  transport,
  isCaptureOnlySmtpHost,
  isPlaceholderFromAddress,
  sendEmail,
  sendResetPasswordEmail,
  sendAccountRestoreEmail,
  sendVerificationEmail,
  sendEmailChangeVerificationEmail,
  sendEmailChangeNoticeEmail,
  sendAccountExistsEmail,
};
