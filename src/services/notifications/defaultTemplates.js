const config = require('../../config/config');

const money = (amountMinor, currency) => `${currency} ${(Number(amountMinor || 0) / 100).toFixed(2)}`;

const preferencesFooter = (payload, channel) => {
  if (channel !== 'email' || (!payload.preferencesUrl && !payload.unsubscribeUrl)) return '';
  return `\n\nManage email preferences: ${payload.preferencesUrl || config.clientUrl}${
    payload.unsubscribeUrl ? `\nUnsubscribe: ${payload.unsubscribeUrl}` : ''
  }`;
};

const renderBooking = (notification) => {
  const { payload = {}, channel } = notification;
  const total = money(payload.totalPriceMinor, payload.currency);
  const greeting = `Dear ${payload.customerName || 'traveller'},`;
  const footer = preferencesFooter(payload, channel);
  const common = `\n\nBooking reference: ${payload.reference}\nTour: ${payload.tourName}\nDeparture: ${payload.departureDate}\nTravellers: ${payload.partySize}\nTotal: ${total}${footer}`;

  switch (notification.type) {
    case 'booking.created':
      return {
        subject: `Booking received: ${payload.tourName}`,
        text: `${greeting}\n\nYour booking has been received.${common}\n\nYour places are held until ${
          payload.holdExpiresAt || 'the payment window closes'
        }. Complete payment to confirm your booking.\n\nIf you did not make this booking, contact support.`,
      };
    case 'booking.confirmed':
      return {
        subject: `Booking confirmed: ${payload.tourName}`,
        text: `${greeting}\n\nYour booking is confirmed.${common}\n\nWe look forward to seeing you.\n\nIf you did not make this booking, contact support.`,
      };
    case 'booking.cancelled':
      return {
        subject: `Booking cancelled: ${payload.tourName}`,
        text: `${greeting}\n\nYour booking has been cancelled.${common}\n\nReason: ${
          payload.cancellationReason || 'Not provided'
        }\nRefund status: ${
          payload.refundAmountMinor > 0 ? `${money(payload.refundAmountMinor, payload.currency)} eligible` : 'No refund due'
        }\n\nIf you have questions, contact support.`,
      };
    case 'booking.reminder':
      return {
        subject: `Trip reminder: ${payload.tourName}`,
        text: `${greeting}\n\nYour trip is coming up.${common}\n\nPlease have your booking reference ready when you meet your guide.\n\nIf you have questions, contact support.`,
      };
    case 'booking.review_request':
      return {
        subject: `How was your trip: ${payload.tourName}?`,
        text: `${greeting}\n\nWe hope you enjoyed your trip.${common}\n\nLeave a review: ${payload.reviewUrl}\n\nYour feedback helps future travellers and the local guides.`,
      };
    case 'booking.refunded':
      return {
        subject: `Refund processed: ${payload.tourName}`,
        text: `${greeting}\n\nA refund of ${money(
          payload.refundAmountMinor,
          payload.currency
        )} has been processed.${common}\n\nIt may take several business days to appear on your statement.\n\nIf you have questions, contact support.`,
      };
    default:
      return {
        subject: 'Booking update',
        text: `${greeting}\n\nThere is an update to your booking.${common}`,
      };
  }
};

const renderSupportReply = (notification) => {
  const { payload = {}, channel } = notification;
  return {
    subject: `Re: ${payload.subject || 'Your support request'}`,
    text: `${payload.greeting || `Dear ${payload.customerName || 'traveller'},`}\n\n${
      payload.message || payload.reply || ''
    }${preferencesFooter(payload, channel)}`,
  };
};

const renderSupportTicketReceived = (notification) => {
  const { payload = {}, channel } = notification;
  const accessLine = payload.accessUrl ? `\n\nView or reply to your request: ${payload.accessUrl}` : '';
  return {
    subject: payload.subject || 'We received your message',
    text: `Dear ${payload.customerName || 'traveller'},\n\nWe have received your support request${
      payload.ticketReference ? ` (${payload.ticketReference})` : ''
    }. Our team will reply as soon as possible.${accessLine}${preferencesFooter(payload, channel)}`,
  };
};

const renderAnnouncement = (notification) => {
  const { payload = {}, channel } = notification;
  return {
    subject: payload.subject || 'Announcement',
    text: `${payload.message || payload.body || ''}${preferencesFooter(payload, channel)}`,
  };
};

const renderGiftCardPurchased = (notification) => {
  const { payload = {}, channel } = notification;
  const amount = payload.amountMinor ? `${Number(payload.amountMinor) / 100} ${payload.currency || ''}`.trim() : 'a';
  return {
    subject: 'You received a gift card',
    text: `Dear ${
      payload.customerName || 'traveller'
    },\n\nA gift card worth ${amount} is ready for you.\n\nGift card code: ${
      payload.giftCardCode || ''
    }\n\nKeep this code private. It can be redeemed against eligible bookings until the expiry date.${preferencesFooter(
      payload,
      channel
    )}`,
  };
};

const renderAuthVerification = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const url = `${config.clientUrl}/verify-email?token=${encodeURIComponent(token)}`;
  return {
    subject: 'Email Verification',
    text: `Dear user,\nTo verify your email, click on this link: ${url}\nIf you did not create an account, then ignore this email.`,
  };
};

const renderAuthPasswordReset = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const url = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
  return {
    subject: 'Reset password',
    text: `Dear user,\nTo reset your password, click on this link: ${url}\nIf you did not request any password resets, then ignore this email.`,
  };
};

const renderAuthAccountExists = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const resetUrl = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
  return {
    subject: 'You already have an account',
    text: `Dear user,\nAn account already exists for this email address.\nSign in: ${config.clientUrl}/login\nIf you forgot your password, reset it here: ${resetUrl}\nIf you did not try to create an account, you can ignore this email.`,
  };
};

const renderAuthAccountRestore = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const url = `${config.clientUrl}/restore-account?token=${encodeURIComponent(token)}`;
  return {
    subject: 'Restore your account',
    text: `Dear user,\nTo request restoration of your deleted account, click on this link: ${url}\nAn administrator must approve the restoration. If you did not request this, ignore this email.`,
  };
};

const renderAuthEmailChangeVerification = (notification) => {
  const token = (notification.payload && notification.payload.token) || '';
  const url = `${config.clientUrl}/email-change/confirm?token=${encodeURIComponent(token)}`;
  return {
    subject: 'Confirm your new email address',
    text: `Dear user,\nTo confirm this new email address for your account, click on this link: ${url}\nIf you did not request this change, ignore this email and your current login email will stay unchanged.`,
  };
};

const renderAuthEmailChangeNotice = (notification) => ({
  subject: 'Email change requested',
  text: `Dear user,\nA request was made to change the email address on your account to ${
    (notification.payload && notification.payload.pendingEmail) || ''
  }.\nThe change will only take effect after the new address is verified. If you did not request this change, please reset your password and contact support.`,
});

const renderGeneric = (notification) => {
  const { payload = {}, channel } = notification;
  return {
    subject: payload.subject || 'Notification',
    text: `${payload.message || payload.text || ''}${preferencesFooter(payload, channel)}`,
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
