/* eslint-disable no-console */
/**
 * Diagnose why verification / password-reset emails are not reaching mailboxes.
 *
 * It checks the three independent gates a queued auth email must pass:
 *   1. the notification outbox is being drained by the `notifications:send` worker;
 *   2. the SMTP endpoint is reachable and can authenticate;
 *   3. the SMTP endpoint actually delivers (a capture-only sandbox never does).
 *
 * Usage:
 *   NODE_ENV=production node scripts/diagnose-email.js
 *   NODE_ENV=production node scripts/diagnose-email.js --send-test=you@example.com
 */
const dns = require('dns').promises;
const mongoose = require('mongoose');
const config = require('../src/config/config');
const emailService = require('../src/services/email.service');
const { JobHeartbeat, Notification, NotificationTemplate } = require('../src/models');

const NOTIFICATION_JOB = 'notifications:send';
const NOTIFICATION_INTERVAL_SECONDS = 60;

const optionValue = (args, name) => {
  const prefix = `${name}=`;
  const found = args.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
};

const domainOf = (address) => {
  const match = String(address || '').match(/<?([^<>\s@]+@[^<>\s]+)>?$/);
  if (!match) return null;
  return match[1].split('@').pop().toLowerCase();
};

const checkFromDomain = async (from) => {
  const domain = domainOf(from);
  if (!domain) return { status: 'fail', message: `EMAIL_FROM is not an email address: ${from || '(empty)'}` };
  try {
    const mx = await dns.resolveMx(domain);
    if (mx.length > 0) return { status: 'pass', message: `${domain} has MX records` };
  } catch (error) {
    try {
      const addresses = await dns.resolve4(domain);
      if (addresses.length > 0) return { status: 'warn', message: `${domain} resolves but has no MX record` };
    } catch (addressError) {
      if (addressError.code === 'ENOTFOUND' || addressError.code === 'ENODATA') {
        return {
          status: 'warn',
          message: `${domain} does not resolve (no MX/A record); a sending domain must be verified to pass SPF/DKIM`,
        };
      }
      return { status: 'warn', message: `Could not check DNS for ${domain} (${addressError.code || addressError.message})` };
    }
  }
  return {
    status: 'warn',
    message: `${domain} does not resolve (no MX/A record); a sending domain must be verified to pass SPF/DKIM`,
  };
};

const main = async () => {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const sendTestTo = optionValue(args, '--send-test');
  const checks = [];
  // When MAILTRAP_TOKEN is set the Mailtrap Email API transport is used and the
  // SMTP settings are bypassed, so SMTP-specific checks do not apply.
  const usesMailtrapApi = Boolean(config.email.mailtrap && config.email.mailtrap.token);

  const record = (name, status, message) => {
    checks.push({ name, status, message });
    if (!json) console.log(`[${status.toUpperCase()}] ${name}: ${message}`);
  };

  if (!json) {
    console.log(`Email delivery diagnostics (NODE_ENV=${config.env})`);
    console.log(`SMTP: ${config.email.smtp.host || '(unset)'}:${config.email.smtp.port || '(unset)'}`);
    console.log(`From: ${config.email.from || '(unset)'}`);
    console.log(`CLIENT_URL: ${config.clientUrl || '(unset)'}`);
    console.log(`Verify-email token lifetime: ${config.jwt.verifyEmailExpirationMinutes} minute(s)`);
    console.log('');
  }

  // 1. Configuration and SMTP reachability.
  if (usesMailtrapApi) {
    record(
      'email-transport',
      'pass',
      'Mailtrap Email API transport is active (MAILTRAP_TOKEN set); SMTP settings are bypassed'
    );
  } else if (!config.email.smtp.host) {
    record('smtp-host', 'fail', 'SMTP_HOST is not set, so queued emails can never be sent');
  } else if (emailService.isCaptureOnlySmtpHost(config.email.smtp.host)) {
    record(
      'smtp-host',
      'fail',
      `${config.email.smtp.host} is a capture-only Mailtrap sandbox: it accepts messages but never delivers them to recipient mailboxes. ` +
        'Configure a live SMTP host with a verified sending domain (for Mailtrap: live.smtp.mailtrap.io).'
    );
  } else {
    record('smtp-host', 'pass', `SMTP host is ${config.email.smtp.host}`);
  }

  if (!config.email.from) {
    record('email-from', 'fail', 'EMAIL_FROM is not set');
  } else if (emailService.isPlaceholderFromAddress(config.email.from)) {
    record('email-from', 'fail', `EMAIL_FROM uses a placeholder domain (${config.email.from})`);
  } else {
    const fromCheck = await checkFromDomain(config.email.from);
    record('email-from', fromCheck.status, fromCheck.message);
  }

  if (config.env === 'production' && /(?:localhost|127\.0\.0\.1)/i.test(config.clientUrl || '')) {
    record(
      'client-url',
      'fail',
      `CLIENT_URL points at localhost, so verification links cannot be opened (${config.clientUrl})`
    );
  } else if (!config.clientUrl) {
    record('client-url', 'fail', 'CLIENT_URL is not set, so verification links have no host');
  } else {
    record('client-url', 'pass', `Verification links use ${config.clientUrl}`);
  }

  if (usesMailtrapApi) {
    record(
      'smtp-connection',
      'warn',
      'Skipped: the Mailtrap API transport has no SMTP verify step; use --send-test=<address> instead'
    );
  } else {
    try {
      await emailService.transport.verify();
      record('smtp-connection', 'pass', 'SMTP connection and authentication succeeded');
    } catch (error) {
      record('smtp-connection', 'fail', `SMTP verify failed: ${error.response || error.message}`);
    }
  }

  // 2. Outbox and worker state.
  let connected = false;
  try {
    await mongoose.connect(config.mongoose.url, { serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs });
    connected = true;
  } catch (error) {
    record('database', 'fail', `Could not connect to MongoDB (${error.message}); outbox checks skipped`);
  }

  if (connected) {
    try {
      const heartbeat = await JobHeartbeat.findOne({ name: NOTIFICATION_JOB }).lean();
      if (!heartbeat || !heartbeat.lastRunAt) {
        record(
          'notification-worker',
          'fail',
          `${NOTIFICATION_JOB} has never run. The outbox is only drained by the scheduled worker ` +
            '(node scripts/run-worker.js, every minute); queueing an email does not send it by itself.'
        );
      } else if (!heartbeat.lastSuccessAt) {
        record(
          'notification-worker',
          'fail',
          `${NOTIFICATION_JOB} ran but never succeeded: ${heartbeat.lastError || 'no error recorded'}`
        );
      } else if (Date.now() - new Date(heartbeat.lastSuccessAt).getTime() > NOTIFICATION_INTERVAL_SECONDS * 2 * 1000) {
        record(
          'notification-worker',
          'fail',
          `${NOTIFICATION_JOB} is stale (last success ${new Date(heartbeat.lastSuccessAt).toISOString()}). ` +
            'Confirm the platform scheduler that runs node scripts/run-worker.js every minute is enabled.'
        );
      } else if (heartbeat.lastErrorAt && new Date(heartbeat.lastErrorAt) > new Date(heartbeat.lastSuccessAt)) {
        record(
          'notification-worker',
          'warn',
          `${NOTIFICATION_JOB} latest run failed: ${heartbeat.lastError || 'no error recorded'}`
        );
      } else {
        record(
          'notification-worker',
          'pass',
          `${NOTIFICATION_JOB} last succeeded ${new Date(heartbeat.lastSuccessAt).toISOString()}`
        );
      }

      const [authSummary, recent, oldestPending] = await Promise.all([
        Notification.aggregate([
          { $match: { type: { $regex: /^auth\./ } } },
          { $group: { _id: { type: '$type', status: '$status' }, count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]),
        Notification.find({ type: 'auth.verify_email' })
          .sort({ createdAt: -1 })
          .limit(5)
          .select('recipient status attempts lastError createdAt sentAt nextAttemptAt')
          .lean(),
        Notification.findOne({ type: 'auth.verify_email', status: 'pending' })
          .sort({ createdAt: 1 })
          .select('createdAt')
          .lean(),
      ]);

      if (authSummary.length === 0) {
        record(
          'auth-outbox',
          'warn',
          'No auth.* notification rows exist; register or request a new verification email first'
        );
      } else {
        const counts = authSummary.map((row) => `${row._id.type}/${row._id.status}=${row.count}`).join(', ');
        const pending = authSummary
          .filter((row) => row._id.type === 'auth.verify_email' && row._id.status === 'pending')
          .reduce((sum, row) => sum + row.count, 0);
        const failed = authSummary
          .filter((row) => row._id.type === 'auth.verify_email' && row._id.status === 'failed')
          .reduce((sum, row) => sum + row.count, 0);
        record(
          'auth-outbox',
          pending > 0 || failed > 0 ? 'fail' : 'pass',
          `auth notification rows: ${counts}${pending > 0 ? ` (${pending} verification email(s) still pending)` : ''}`
        );
      }

      const rowStatus = (status) => {
        if (status === 'sent') return 'pass';
        if (status === 'failed') return 'fail';
        return 'warn';
      };
      recent.forEach((row) => {
        const sent = row.sentAt ? `, sent=${new Date(row.sentAt).toISOString()}` : '';
        const lastError = row.lastError ? `, lastError=${row.lastError}` : '';
        const detail = `${row.recipient} ${row.status}, attempts=${row.attempts}, created=${new Date(
          row.createdAt
        ).toISOString()}${sent}${lastError}`;
        record('auth.verify_email', rowStatus(row.status), detail);
      });

      if (oldestPending) {
        const ageMinutes = Math.round((Date.now() - new Date(oldestPending.createdAt).getTime()) / 60000);
        if (ageMinutes >= config.jwt.verifyEmailExpirationMinutes) {
          record(
            'pending-age',
            'warn',
            `Oldest pending verification email is ${ageMinutes} minutes old; its link has already expired ` +
              `(${config.jwt.verifyEmailExpirationMinutes}-minute token lifetime). Resend after fixing delivery.`
          );
        }
      }

      const published = await NotificationTemplate.findOne({
        key: 'auth.verify_email',
        channel: 'email',
        status: 'published',
      })
        .sort({ version: -1 })
        .select('version subject')
        .lean();
      if (published && !published.subject) {
        record(
          'template',
          'fail',
          `Published auth.verify_email template v${published.version} has no subject; sending will fail`
        );
      } else if (published) {
        record('template', 'pass', `Published auth.verify_email template v${published.version} is in use`);
      } else {
        record('template', 'pass', 'Using the built-in auth.verify_email template');
      }
    } catch (error) {
      record('outbox', 'fail', `Could not inspect the outbox: ${error.message}`);
    }
  }

  if (sendTestTo) {
    try {
      await emailService.sendEmail(
        sendTestTo,
        'API email delivery test',
        'This is a test message from scripts/diagnose-email.js.'
      );
      record('send-test', 'pass', `Test email accepted by SMTP for ${sendTestTo}; check the mailbox and junk folder`);
    } catch (error) {
      record('send-test', 'fail', `Test email failed: ${error.response || error.message}`);
    }
  }

  if (connected) await mongoose.disconnect();

  const failed = checks.filter((check) => check.status === 'fail').length;
  const warned = checks.filter((check) => check.status === 'warn').length;
  if (json) {
    console.log(JSON.stringify({ checkedAt: new Date().toISOString(), env: config.env, failed, warned, checks }, null, 2));
  } else {
    console.log('');
    console.log(`${failed} failure(s), ${warned} warning(s)`);
    if (failed > 0) {
      console.log(
        'Operator views: GET /v1/admin/jobs/notifications:send and GET /v1/admin/notification-outbox?type=auth.verify_email'
      );
    }
  }
  if (failed > 0) process.exitCode = 1;
};

main().catch((error) => {
  console.error('Email diagnostics failed:', error.message);
  process.exitCode = 1;
});
