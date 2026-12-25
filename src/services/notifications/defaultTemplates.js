const config = require('../../config/config');
const {
  anchor,
  paragraph,
  paragraphHtml,
  multilineParagraph,
  button,
  fallbackLink,
  details,
  callout,
  renderEmailLayout,
} = require('./emailLayout');

const money = (amountMinor, currency) => `${currency} ${(Number(amountMinor || 0) / 100).toFixed(2)}`;

const durationText = (minutes) => {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return 'a short time';
  if (value % 1440 === 0) return `${value / 1440} day${value === 1440 ? '' : 's'}`;
  if (value % 60 === 0) return `${value / 60} hour${value === 60 ? '' : 's'}`;
  return `${value} minute${value === 1 ? '' : 's'}`;
};

const preferencesFooter = (payload, channel) => {
  if (channel !== 'email' || (!payload.preferencesUrl && !payload.unsubscribeUrl)) return '';
  return `\n\nManage email preferences: ${payload.preferencesUrl || config.clientUrl}${
    payload.unsubscribeUrl ? `\nUnsubscribe: ${payload.unsubscribeUrl}` : ''
  }`;
};

const preferenceLinks = (payload, channel) => {
  if (channel !== 'email') return [];
  const links = [];
  if (payload.preferencesUrl) links.push({ href: payload.preferencesUrl, label: 'Manage email preferences' });
  if (payload.unsubscribeUrl) links.push({ href: payload.unsubscribeUrl, label: 'Unsubscribe' });
  return links;
};

const emailOnly = (channel) => !channel || channel === 'email';

const renderBooking = (notification) => {
  const { payload = {}, channel } = notification;
  const total = money(payload.totalPriceMinor, payload.currency);
  const greeting = `Dear ${payload.customerName || 'traveller'},`;
  const footer = preferencesFooter(payload, channel);
  const common = `\n\nBooking reference: ${payload.reference}\nTour: ${payload.tourName}\nDeparture: ${payload.departureDate}\nTravellers: ${payload.partySize}\nTotal: ${total}${footer}`;
  const isEmail = emailOnly(channel);
  const links = preferenceLinks(payload, channel);
  const rows = [
    ['Booking reference', payload.reference],
    ['Tour', payload.tourName],
    ['Departure', payload.departureDate],
    ['Travellers', payload.partySize],
    ['Total', total],
  ];
  const email = (heading, preheader, bodyHtml) =>
    renderEmailLayout({
      title: heading,
      preheader,
      heading,
      bodyHtml,
      links,
    });

  switch (notification.type) {
    case 'booking.created': {
      const subject = `Booking received: ${payload.tourName}`;
      const hold = `Your places are held until ${
        payload.holdExpiresAt || 'the payment window closes'
      }. Complete payment to confirm your booking.`;
      return {
        subject,
        text: `${greeting}\n\nYour booking has been received.${common}\n\n${hold}\n\nIf you did not make this booking, contact support.`,
        ...(isEmail
          ? {
              html: email(
                'Booking received',
                `Booking ${payload.reference || ''} is held until ${payload.holdExpiresAt || 'the payment window closes'}.`,
                [
                  paragraph(greeting),
                  paragraph('Your booking has been received.'),
                  details(rows),
                  paragraph(hold),
                  paragraph('If you did not make this booking, contact support.', { muted: true, small: true }),
                ]
              ),
            }
          : {}),
      };
    }
    case 'booking.confirmed': {
      const subject = `Booking confirmed: ${payload.tourName}`;
      return {
        subject,
        text: `${greeting}\n\nYour booking is confirmed.${common}\n\nWe look forward to seeing you.\n\nIf you did not make this booking, contact support.`,
        ...(isEmail
          ? {
              html: email('Booking confirmed', `Booking ${payload.reference || ''} is confirmed.`, [
                paragraph(greeting),
                paragraph('Your booking is confirmed.'),
                details(rows),
                paragraph('We look forward to seeing you.'),
                paragraph('If you did not make this booking, contact support.', { muted: true, small: true }),
              ]),
            }
          : {}),
      };
    }
    case 'booking.cancelled': {
      const subject = `Booking cancelled: ${payload.tourName}`;
      const reason = payload.cancellationReason || 'Not provided';
      const refundStatus =
        payload.refundAmountMinor > 0 ? `${money(payload.refundAmountMinor, payload.currency)} eligible` : 'No refund due';
      return {
        subject,
        text: `${greeting}\n\nYour booking has been cancelled.${common}\n\nReason: ${reason}\nRefund status: ${refundStatus}\n\nIf you have questions, contact support.`,
        ...(isEmail
          ? {
              html: email('Booking cancelled', `Booking ${payload.reference || ''} has been cancelled.`, [
                paragraph(greeting),
                paragraph('Your booking has been cancelled.'),
                details(
                  rows.concat([
                    ['Reason', reason],
                    ['Refund status', refundStatus],
                  ])
                ),
                paragraph('If you have questions, contact support.', { muted: true, small: true }),
              ]),
            }
          : {}),
      };
    }
    case 'booking.reminder': {
      const subject = `Trip reminder: ${payload.tourName}`;
      return {
        subject,
        text: `${greeting}\n\nYour trip is coming up.${common}\n\nPlease have your booking reference ready when you meet your guide.\n\nIf you have questions, contact support.`,
        ...(isEmail
          ? {
              html: email('Your trip is coming up', `A reminder for booking ${payload.reference || ''}.`, [
                paragraph(greeting),
                paragraph('Your trip is coming up.'),
                details(rows),
                paragraph('Please have your booking reference ready when you meet your guide.'),
                paragraph('If you have questions, contact support.', { muted: true, small: true }),
              ]),
            }
          : {}),
      };
    }
    case 'booking.review_request': {
      const subject = `How was your trip: ${payload.tourName}?`;
      return {
        subject,
        text: `${greeting}\n\nWe hope you enjoyed your trip.${common}\n\nLeave a review: ${payload.reviewUrl}\n\nYour feedback helps future travellers and the local guides.`,
        ...(isEmail
          ? {
              html: email('How was your trip?', `Share your experience of ${payload.tourName || 'your trip'}.`, [
                paragraph(greeting),
                paragraph('We hope you enjoyed your trip.'),
                details(rows),
                paragraph('Your feedback helps future travellers and the local guides.'),
                button(payload.reviewUrl, 'Leave a review'),
                fallbackLink(payload.reviewUrl),
              ]),
            }
          : {}),
      };
    }
    case 'booking.refunded': {
      const subject = `Refund processed: ${payload.tourName}`;
      return {
        subject,
        text: `${greeting}\n\nA refund of ${money(
          payload.refundAmountMinor,
          payload.currency
        )} has been processed.${common}\n\nIt may take several business days to appear on your statement.\n\nIf you have questions, contact support.`,
        ...(isEmail
          ? {
              html: email('Refund processed', `A refund for booking ${payload.reference || ''} has been processed.`, [
                paragraph(greeting),
                paragraph(`A refund of ${money(payload.refundAmountMinor, payload.currency)} has been processed.`),
                details(rows),
                paragraph('It may take several business days to appear on your statement.'),
                paragraph('If you have questions, contact support.', { muted: true, small: true }),
              ]),
            }
          : {}),
      };
    }
    default: {
      const subject = 'Booking update';
      return {
        subject,
        text: `${greeting}\n\nThere is an update to your booking.${common}`,
        ...(isEmail
          ? {
              html: email('Booking update', `An update for booking ${payload.reference || ''}.`, [
                paragraph(greeting),
                paragraph('There is an update to your booking.'),
                details(rows),
                paragraph('If you have questions, contact support.', { muted: true, small: true }),
              ]),
            }
          : {}),
      };
    }
  }
};

const renderSupportReply = (notification) => {
  const { payload = {}, channel } = notification;
  const subject = `Re: ${payload.subject || 'Your support request'}`;
  const greeting = payload.greeting || `Dear ${payload.customerName || 'traveller'},`;
  const message = payload.message || payload.reply || '';
  return {
    subject,
    text: `${greeting}\n\n${message}${preferencesFooter(payload, channel)}`,
    ...(emailOnly(channel)
      ? {
          html: renderEmailLayout({
            title: subject,
            preheader: String(message).replace(/\s+/g, ' ').trim().slice(0, 140),
            heading: 'We replied to your request',
            bodyHtml: [paragraph(greeting), multilineParagraph(message)].join(''),
            links: preferenceLinks(payload, channel),
          }),
        }
      : {}),
  };
};

const renderSupportTicketReceived = (notification) => {
  const { payload = {}, channel } = notification;
  const subject = payload.subject || 'We received your message';
  const accessLine = payload.accessUrl ? `\n\nView or reply to your request: ${payload.accessUrl}` : '';
  const intro = `We have received your support request${
    payload.ticketReference ? ` (${payload.ticketReference})` : ''
  }. Our team will reply as soon as possible.`;
  return {
    subject,
    text: `Dear ${payload.customerName || 'traveller'},\n\n${intro}${accessLine}${preferencesFooter(payload, channel)}`,
    ...(emailOnly(channel)
      ? {
          html: renderEmailLayout({
            title: subject,
            preheader: intro,
            heading: subject,
            bodyHtml: [
              paragraph(`Dear ${payload.customerName || 'traveller'},`),
              paragraph(intro),
              button(payload.accessUrl, 'View your request'),
              fallbackLink(payload.accessUrl),
            ].join(''),
            links: preferenceLinks(payload, channel),
          }),
        }
      : {}),
  };
};

const renderAnnouncement = (notification) => {
  const { payload = {}, channel } = notification;
  const subject = payload.subject || 'Announcement';
  const message = payload.message || payload.body || '';
  return {
    subject,
    text: `${message}${preferencesFooter(payload, channel)}`,
    ...(emailOnly(channel)
      ? {
          html: renderEmailLayout({
            title: subject,
            preheader: String(message).replace(/\s+/g, ' ').trim().slice(0, 140),
            heading: subject,
            bodyHtml: multilineParagraph(message),
            links: preferenceLinks(payload, channel),
          }),
        }
      : {}),
  };
};

const renderGiftCardPurchased = (notification) => {
  const { payload = {}, channel } = notification;
  const amount = payload.amountMinor ? `${Number(payload.amountMinor) / 100} ${payload.currency || ''}`.trim() : 'a';
  const subject = 'You received a gift card';
  const note = 'Keep this code private. It can be redeemed against eligible bookings until the expiry date.';
  return {
    subject,
    text: `Dear ${
      payload.customerName || 'traveller'
    },\n\nA gift card worth ${amount} is ready for you.\n\nGift card code: ${
      payload.giftCardCode || ''
    }\n\n${note}${preferencesFooter(payload, channel)}`,
    ...(emailOnly(channel)
      ? {
          html: renderEmailLayout({
            title: subject,
            preheader: `A ${amount} Zim Tourism gift card is ready for you.`,
            heading: subject,
            bodyHtml: [
              paragraph(`Dear ${payload.customerName || 'traveller'},`),
              paragraph(`A gift card worth ${amount} is ready for you.`),
              callout('Gift card code', payload.giftCardCode || ''),
              paragraph(note, { muted: true, small: true }),
            ].join(''),
            links: preferenceLinks(payload, channel),
          }),
        }
      : {}),
  };
};

const authEmail = ({ subject, text, heading, preheader, bodyHtml, links = [] }) => ({
  subject,
  text,
  html: renderEmailLayout({ title: subject, preheader, heading, bodyHtml, links }),
});

const renderAuthVerification = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const url = `${config.clientUrl}/verify-email?token=${encodeURIComponent(token)}`;
  const expiry = durationText(config.jwt.verifyEmailExpirationMinutes);
  const subject = 'Email Verification';
  const text = `Dear user,\nTo verify your email, click on this link: ${url}\nIf you did not create an account, then ignore this email.`;
  if (!emailOnly(notification.channel)) return { subject, text };
  return authEmail({
    subject,
    text,
    heading: 'Confirm your email address',
    preheader: `Confirm your Zim Tourism email address. This link expires in ${expiry}.`,
    bodyHtml: [
      paragraph('Welcome to Zim Tourism. Please confirm this email address to activate your account.'),
      button(url, 'Verify email address'),
      fallbackLink(url),
      paragraph(`This link expires in ${expiry}. If it has expired, request a new verification email.`, {
        muted: true,
        small: true,
      }),
      paragraph('If you did not create an account, you can safely ignore this email.', { muted: true, small: true }),
    ].join(''),
  });
};

const renderAuthPasswordReset = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const url = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const expiry = durationText(config.jwt.resetPasswordExpirationMinutes);
  const subject = 'Reset your password';
  const text = `Dear user,\nTo reset your password, click on this link: ${url}\nIf you did not request any password resets, then ignore this email.`;
  if (!emailOnly(notification.channel)) return { subject, text };
  return authEmail({
    subject,
    text,
    heading: 'Reset your password',
    preheader: `Reset your Zim Tourism password. This link expires in ${expiry}.`,
    bodyHtml: [
      paragraph('We received a request to reset your Zim Tourism password.'),
      button(url, 'Reset password'),
      fallbackLink(url),
      paragraph(`This link expires in ${expiry}. If it has expired, request a new reset link.`, {
        muted: true,
        small: true,
      }),
      paragraph(
        'If you did not request a password reset, you can safely ignore this email. Your password will not change.',
        {
          muted: true,
          small: true,
        }
      ),
    ].join(''),
  });
};

const renderAuthAccountExists = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const loginUrl = `${config.clientUrl}/login`;
  const resetUrl = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const expiry = durationText(config.jwt.resetPasswordExpirationMinutes);
  const subject = 'You already have an account';
  const text = `Dear user,\nAn account already exists for this email address.\nSign in: ${loginUrl}\nIf you forgot your password, reset it here: ${resetUrl}\nIf you did not try to create an account, you can ignore this email.`;
  if (!emailOnly(notification.channel)) return { subject, text };
  return authEmail({
    subject,
    text,
    heading: subject,
    preheader: 'An account already exists for this email address. Sign in or reset your password.',
    bodyHtml: [
      paragraph('An account already exists for this email address.'),
      button(loginUrl, 'Sign in'),
      paragraphHtml(`Forgot your password? ${anchor(resetUrl, 'Reset it here')}. This link expires in ${expiry}.`),
      paragraph('If you did not try to create an account, you can ignore this email.', { muted: true, small: true }),
    ].join(''),
  });
};

const renderAuthAccountRestore = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const url = `${config.clientUrl}/restore-account?token=${encodeURIComponent(token)}`;
  const expiry = durationText(config.jwt.resetPasswordExpirationMinutes);
  const subject = 'Restore your account';
  const text = `Dear user,\nTo request restoration of your deleted account, click on this link: ${url}\nAn administrator must approve the restoration. If you did not request this, ignore this email.`;
  if (!emailOnly(notification.channel)) return { subject, text };
  return authEmail({
    subject,
    text,
    heading: 'Restore your account',
    preheader: 'Request restoration of your Zim Tourism account.',
    bodyHtml: [
      paragraph('To request restoration of your deleted account, use the link below.'),
      button(url, 'Request account restoration'),
      fallbackLink(url),
      paragraph(`This link expires in ${expiry}. An administrator must approve the restoration.`, {
        muted: true,
        small: true,
      }),
      paragraph('If you did not request this, you can safely ignore this email.', { muted: true, small: true }),
    ].join(''),
  });
};

const renderAuthEmailChangeVerification = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const url = `${config.clientUrl}/email-change/confirm?token=${encodeURIComponent(token)}`;
  const expiry = durationText(config.jwt.verifyEmailExpirationMinutes);
  const subject = 'Confirm your new email address';
  const text = `Dear user,\nTo confirm this new email address for your account, click on this link: ${url}\nIf you did not request this change, ignore this email and your current login email will stay unchanged.`;
  if (!emailOnly(notification.channel)) return { subject, text };
  return authEmail({
    subject,
    text,
    heading: subject,
    preheader: `Confirm this new email address for your Zim Tourism account. This link expires in ${expiry}.`,
    bodyHtml: [
      paragraph('To confirm this new email address for your Zim Tourism account, use the button below.'),
      button(url, 'Confirm email address'),
      fallbackLink(url),
      paragraph(`This link expires in ${expiry}.`, { muted: true, small: true }),
      paragraph('If you did not request this change, ignore this email and your current login email will stay unchanged.', {
        muted: true,
        small: true,
      }),
    ].join(''),
  });
};

const renderAuthEmailChangeNotice = (notification) => {
  const pendingEmail = (notification.payload && notification.payload.pendingEmail) || '';
  const subject = 'Email change requested';
  const text = `Dear user,\nA request was made to change the email address on your account to ${pendingEmail}.\nThe change will only take effect after the new address is verified. If you did not request this change, please reset your password and contact support.`;
  if (!emailOnly(notification.channel)) return { subject, text };
  return authEmail({
    subject,
    text,
    heading: subject,
    preheader: `A request was made to change your Zim Tourism email address to ${pendingEmail}.`,
    bodyHtml: [
      paragraph('A request was made to change the email address on your Zim Tourism account to:'),
      callout('New email address', pendingEmail),
      paragraph('The change will only take effect after the new address is verified.'),
      paragraph('If you did not request this change, please reset your password and contact support.', {
        muted: true,
        small: true,
      }),
    ].join(''),
  });
};

const renderGeneric = (notification) => {
  const { payload = {}, channel } = notification;
  const subject = payload.subject || 'Notification';
  const message = payload.message || payload.text || '';
  return {
    subject,
    text: `${message}${preferencesFooter(payload, channel)}`,
    ...(emailOnly(channel)
      ? {
          html: renderEmailLayout({
            title: subject,
            preheader: String(message).replace(/\s+/g, ' ').trim().slice(0, 140),
            heading: subject,
            bodyHtml: multilineParagraph(message),
            links: preferenceLinks(payload, channel),
          }),
        }
      : {}),
  };
};

module.exports = {
  'booking.created': renderBooking,
  'booking.confirmed': renderBooking,
  'booking.cancelled': renderBooking,
  'booking.reminder': renderBooking,
  'booking.review_request': renderBooking,
  'booking.refunded': renderBooking,
  'support.ticket_received': renderSupportTicketReceived,
  'support.reply': renderSupportReply,
  'gift_card.purchased': renderGiftCardPurchased,
  announcement: renderAnnouncement,
  'system.generic': renderGeneric,
  'auth.verify_email': renderAuthVerification,
  'auth.password_reset': renderAuthPasswordReset,
  'auth.account_exists': renderAuthAccountExists,
  'auth.account_restore': renderAuthAccountRestore,
  'auth.email_change_verification': renderAuthEmailChangeVerification,
  'auth.email_change_notice': renderAuthEmailChangeNotice,
};
