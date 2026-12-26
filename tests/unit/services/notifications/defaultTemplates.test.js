const config = require('../../../../src/config/config');
const templates = require('../../../../src/services/notifications/defaultTemplates');
const { BRAND } = require('../../../../src/services/notifications/emailLayout');

const bookingPayload = {
  customerName: 'Tendai',
  tourName: 'Victoria Falls',
  departureDate: '2027-02-01',
  partySize: 2,
  totalPriceMinor: 12345,
  currency: 'USD',
  reference: 'BK-123',
  cancellationReason: 'Plans changed',
  refundAmountMinor: 5000,
  reviewUrl: `${config.clientUrl}/tours/victoria-falls#reviews`,
  preferencesUrl: `${config.clientUrl}/account/notifications`,
  unsubscribeUrl: `${config.clientUrl}/notifications/unsubscribe?token=abc`,
  holdExpiresAt: '2027-01-20T10:00:00.000Z',
};

const emailCases = [
  ['booking.created', bookingPayload],
  ['booking.confirmed', bookingPayload],
  ['booking.cancelled', bookingPayload],
  ['booking.reminder', bookingPayload],
  ['booking.review_request', bookingPayload],
  ['booking.refunded', bookingPayload],
  [
    'support.ticket_received',
    {
      customerName: 'Tendai',
      subject: 'Booking question',
      ticketReference: 'SUP-1',
      accessUrl: `${config.clientUrl}/support/access?token=abc`,
      preferencesUrl: `${config.clientUrl}/account/notifications`,
    },
  ],
  [
    'support.reply',
    {
      customerName: 'Tendai',
      subject: 'Booking question',
      message: 'We fixed it.\nThanks for your patience.',
      preferencesUrl: `${config.clientUrl}/account/notifications`,
      unsubscribeUrl: `${config.clientUrl}/notifications/unsubscribe?token=abc`,
    },
  ],
  [
    'gift_card.purchased',
    {
      customerName: 'Tendai',
      amountMinor: 5000,
      currency: 'USD',
      giftCardCode: 'GIFT-1234',
      preferencesUrl: `${config.clientUrl}/account/notifications`,
    },
  ],
  ['announcement', { subject: 'New tours', message: 'Explore the east.\nBook now.' }],
  ['system.generic', { subject: 'Account update', message: 'Something changed.' }],
  ['auth.verify_email', { token: 'verify+token' }],
  ['auth.password_reset', { token: 'reset+token' }],
  ['auth.account_exists', { token: 'reset+token' }],
  ['auth.account_restore', { token: 'restore+token' }],
  ['auth.email_change_verification', { token: 'change+token' }],
  ['auth.email_change_notice', { pendingEmail: 'new@example.com' }],
];

describe('default notification templates', () => {
  test.each(emailCases)('%s renders branded HTML alongside plain text', (type, payload) => {
    const rendered = templates[type]({ type, channel: 'email', payload });

    expect(rendered.subject).toEqual(expect.any(String));
    expect(rendered.text).toEqual(expect.any(String));
    expect(rendered.html).toContain('<!DOCTYPE html>');
    expect(rendered.html).toContain(BRAND.name);
    expect(rendered.html).toContain('role="presentation"');
    expect(rendered.html).not.toContain('undefined');
  });

  test.each([
    'booking.created',
    'support.ticket_received',
    'gift_card.purchased',
    'auth.verify_email',
    'auth.password_reset',
  ])('%s omits HTML for non-email channels', (type) => {
    const rendered = templates[type]({ type, channel: 'sms', payload: { token: 't' } });
    expect(rendered.html).toBeUndefined();
    expect(rendered.text).toEqual(expect.any(String));
  });

  test('the verification email carries the branded call to action and lifetime', () => {
    const rendered = templates['auth.verify_email']({ channel: 'email', payload: { token: 'verify+token' } });

    expect(rendered.subject).toBe('Email Verification');
    expect(rendered.html).toContain(`${config.clientUrl}/verify-email?token=verify%2Btoken`);
    expect(rendered.html).toContain('Verify email address');
    expect(rendered.html).toContain('This link expires in 1 hour');
    expect(rendered.text).toContain(`${config.clientUrl}/verify-email?token=verify%2Btoken`);
  });

  test('escapes dynamic values placed in branded HTML', () => {
    const rendered = templates['auth.email_change_notice']({
      channel: 'email',
      payload: { pendingEmail: '<img src=x onerror=alert(1)>@example.com' },
    });

    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.html).toContain('&lt;img src=x onerror=alert(1)&gt;@example.com');

    const booking = templates['booking.created']({
      type: 'booking.created',
      channel: 'email',
      payload: { ...bookingPayload, customerName: '<script>alert(1)</script>' },
    });
    expect(booking.html).not.toContain('<script>alert(1)</script>');
    expect(booking.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  test('bookings keep preferences and unsubscribe links in the HTML footer', () => {
    const rendered = templates['booking.created']({
      type: 'booking.created',
      channel: 'email',
      payload: bookingPayload,
    });

    expect(rendered.html).toContain(bookingPayload.preferencesUrl);
    expect(rendered.html).toContain('Manage email preferences');
    expect(rendered.html).toContain(bookingPayload.unsubscribeUrl);
    expect(rendered.html).toContain('Unsubscribe');
    expect(rendered.html).toContain('BK-123');
    expect(rendered.html).toContain('Tour');
  });

  test('review requests include the review link as a button', () => {
    const rendered = templates['booking.review_request']({
      type: 'booking.review_request',
      channel: 'email',
      payload: bookingPayload,
    });

    expect(rendered.html).toContain(bookingPayload.reviewUrl);
    expect(rendered.html).toContain('Leave a review');
  });

  test('account-exists email keeps its reset link as an anchor, not escaped markup', () => {
    const rendered = templates['auth.account_exists']({ channel: 'email', payload: { token: 'reset+token' } });
    const resetUrl = `${config.clientUrl}/reset-password?token=reset%2Btoken`;

    expect(rendered.html).toContain(`<a href="${resetUrl}"`);
    expect(rendered.html).not.toContain('&lt;a href=');
    expect(rendered.html).toContain(`${config.clientUrl}/login`);
  });
});
