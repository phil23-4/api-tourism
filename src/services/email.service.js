const nodemailer = require('nodemailer');
const { MailtrapTransport } = require('mailtrap');
const config = require('../config/config');
const logger = require('../config/logger');
const { renderCodeTemplate } = require('./notifications/templateRegistry');

const captureOnlyHostPatterns = [/(^|\.)sandbox\.smtp\.mailtrap\.io$/i];
const placeholderFromPatterns = [/@(?:example\.(?:com|org|net)|test\.(?:com|org))$/i];

const isCaptureOnlySmtpHost = (host) => captureOnlyHostPatterns.some((pattern) => pattern.test(String(host || '')));

const isPlaceholderFromAddress = (from) => {
  const address = (String(from || '').match(/<([^>]+)>/) || [null, String(from || '')])[1];
  return placeholderFromPatterns.some((pattern) => pattern.test(address));
};

const mailtrap = config.email.mailtrap || {};
// When MAILTRAP_TOKEN is set the Mailtrap Email API transport is used; otherwise
// the generic SMTP transport from config.email.smtp is used. The API token is a
// secret (environment); the category is an ordinary setup value from config.
const usesMailtrapApi = Boolean(mailtrap.token);

const transport = usesMailtrapApi
  ? nodemailer.createTransport(MailtrapTransport({ token: mailtrap.token }))
  : nodemailer.createTransport(config.email.smtp);

/* istanbul ignore next */
if (config.env !== 'test' && !usesMailtrapApi && typeof transport.verify === 'function') {
  transport
    .verify()
    .then(() => logger.info('Connected to email server'))
    .catch(() => logger.warn('Unable to connect to email server. Make sure you have configured the SMTP options in .env'));
}

// A sandbox mailbox accepts and captures messages but never forwards them to
// the recipient; warn loudly so a capture-only host is not mistaken for a
// working production mail path.
if (config.env === 'production' && !usesMailtrapApi && isCaptureOnlySmtpHost(config.email.smtp.host)) {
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
  if (usesMailtrapApi && mailtrap.category) msg.category = mailtrap.category;
  await transport.sendMail(msg);
};

/**
 * Render one of the code-registered email templates. The direct helpers below
 * stay for callers that already hold a token; the notification outbox resolves
 * the same templates, so both paths share the branded HTML and plain-text
 * alternative.
 * @param {string} to
 * @param {string} type
 * @param {Object} payload
 * @returns {Promise}
 */
const sendAuthEmail = async (to, type, payload) => {
  const rendered = renderCodeTemplate({ type, channel: 'email', payload });
  await sendEmail(to, rendered.subject, rendered.text, rendered.html);
};

/**
 * Send reset password email
 * @param {string} to
 * @param {string} token
 * @returns {Promise}
 */
const sendResetPasswordEmail = (to, token) => sendAuthEmail(to, 'auth.password_reset', { token });

/**
 * Send account restore email
 * @param {string} to
 * @param {string} token
 * @returns {Promise}
 */
const sendAccountRestoreEmail = (to, token) => sendAuthEmail(to, 'auth.account_restore', { token });

/**
 * Send verification email
 * @param {string} to
 * @param {string} token
 * @returns {Promise}
 */
const sendVerificationEmail = (to, token) => sendAuthEmail(to, 'auth.verify_email', { token });

/**
 * Send the confirmation link for a pending email address to that new address.
 * @param {string} to - proposed new email address
 * @param {string} token
 * @returns {Promise}
 */
const sendEmailChangeVerificationEmail = (to, token) => sendAuthEmail(to, 'auth.email_change_verification', { token });

/**
 * Notify the current account email that a change has been requested. This
 * message deliberately contains no confirmation token.
 * @param {string} to - current email address
 * @param {string} pendingEmail - proposed new email address
 * @returns {Promise}
 */
const sendEmailChangeNoticeEmail = (to, pendingEmail) => sendAuthEmail(to, 'auth.email_change_notice', { pendingEmail });

/**
 * Tell the owner of an existing account that a registration was attempted.
 * The reset link gives someone who forgot they signed up a way back in without
 * revealing to the caller whether the address is registered.
 * @param {string} to
 * @param {string} token - reset password token
 * @returns {Promise}
 */
const sendAccountExistsEmail = (to, token) => sendAuthEmail(to, 'auth.account_exists', { token });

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
