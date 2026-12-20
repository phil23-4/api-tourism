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
};
