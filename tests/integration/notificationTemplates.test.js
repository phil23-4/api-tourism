const setupTestDB = require('../utils/setupTestDB');
const { Notification, NotificationTemplate, User } = require('../../src/models');
const notificationService = require('../../src/services/notification.service');
const emailService = require('../../src/services/email.service');
const { insertUsers, userOne } = require('../fixtures/user.fixture');

setupTestDB();

describe('Generic notification outbox and templates', () => {
  let sendEmail;

  beforeEach(() => {
    sendEmail = jest.spyOn(emailService, 'sendEmail').mockResolvedValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('uses a published database template before the code default', async () => {
    await NotificationTemplate.create({
      key: 'booking.created',
      channel: 'email',
      locale: 'en',
      version: 1,
      status: 'published',
      subject: 'Custom subject for {{tourName}}',
      text: 'Hello {{customerName}} from {{reference}}',
      publishedAt: new Date(),
    });
    await Notification.create({
      type: 'booking.created',
      recipient: 'traveller@example.com',
      template: 'booking.created',
      payload: { tourName: 'Victoria Falls', customerName: 'Tendai', reference: 'BK-1' },
      dedupeKey: 'test:database-template',
      nextAttemptAt: new Date(Date.now() - 1000),
    });

    await notificationService.processPending();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][1]).toBe('Custom subject for Victoria Falls');
    expect(sendEmail.mock.calls[0][2]).toBe('Hello Tendai from BK-1');
  });

  test('enqueues generic messages and can bypass booking preferences for transactional mail', async () => {
    await insertUsers([userOne]);
    await User.updateOne({ _id: userOne._id }, { $set: { 'notificationPreferences.bookingUpdates': false } });

    await notificationService.enqueueGenericNotification({
      type: 'support.reply',
      recipient: userOne.email,
      template: 'support.reply',
      user: userOne._id,
      payload: { customerName: 'Tendai', subject: 'Booking question', message: 'Here is our answer.' },
      dedupeKey: 'support:ticket:1:reply',
      respectPreferences: false,
    });
    await notificationService.enqueueGenericNotification({
      type: 'support.reply',
      recipient: userOne.email,
      template: 'support.reply',
      user: userOne._id,
      payload: { customerName: 'Tendai', subject: 'Booking question', message: 'Preference-gated copy.' },
      dedupeKey: 'support:ticket:1:reply-gated',
    });

    const result = await notificationService.processPending();
    expect(result).toMatchObject({ sent: 1, skipped: 1, processed: 2 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][2]).toContain('Here is our answer.');
    expect(sendEmail.mock.calls[0][2]).not.toContain('Preference-gated copy.');
  });

  test('requires a dedupe key for generic outbox entries', async () => {
    await expect(
      notificationService.enqueueGenericNotification({
        type: 'system.generic',
        recipient: 'traveller@example.com',
        payload: { message: 'Hello' },
      })
    ).rejects.toMatchObject({ errorCode: 'NOTIFICATION_DEDUPE_KEY_REQUIRED' });
  });

  test('escapes interpolated values in published HTML templates', async () => {
    await NotificationTemplate.create({
      key: 'system.generic.html',
      channel: 'email',
      locale: 'en',
      version: 1,
      status: 'published',
      subject: 'HTML test',
      text: 'HTML test',
      html: '<p>Hello {{name}}</p>',
      publishedAt: new Date(),
    });
    await Notification.create({
      type: 'system.generic',
      recipient: 'traveller@example.com',
      template: 'system.generic.html',
      payload: { name: '<script>alert(1)</script>' },
      dedupeKey: 'test:html-template',
      nextAttemptAt: new Date(Date.now() - 1000),
    });

    await notificationService.processPending();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][3]).toBe('<p>Hello &lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });

  test('wraps a text-only published email template in the branded HTML layout', async () => {
    await NotificationTemplate.create({
      key: 'support.reply.text-only',
      channel: 'email',
      locale: 'en',
      version: 1,
      status: 'published',
      subject: 'Hello {{customerName}}',
      text: 'Message from {{customerName}}:\n\n<script>alert(1)</script>',
      publishedAt: new Date(),
    });
    await Notification.create({
      type: 'support.reply',
      recipient: 'traveller@example.com',
      template: 'support.reply.text-only',
      payload: { customerName: 'Tendai' },
      dedupeKey: 'test:branded-text-template',
      nextAttemptAt: new Date(Date.now() - 1000),
    });

    await notificationService.processPending();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const html = sendEmail.mock.calls[0][3];
    expect(html).toContain('Zim Tourism');
    expect(html).toContain('role="presentation"');
    expect(html).toContain('Tendai');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });
});
