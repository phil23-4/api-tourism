const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, IdempotencyKey, Notification, NotificationTemplate } = require('../../src/models');
const templateResolver = require('../../src/services/notifications/templateResolver');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createTemplate = (overrides = {}) =>
  request(app)
    .post('/v1/admin/notification-templates')
    .set('Authorization', `Bearer ${adminAccessToken}`)
    .send({
      key: 'support.reply.admin',
      channel: 'email',
      locale: 'en',
      subject: 'Hello {{customerName}}',
      text: 'Message: {{message}}',
      variables: ['customerName', 'message'],
      ...overrides,
    });

describe('Notification template administration', () => {
  test('creates drafts, previews, publishes, versions, and archives templates', async () => {
    await insertUsers([admin]);
    const created = await createTemplate().expect(httpStatus.CREATED);
    const firstId = created.body.template.id;
    expect(created.body.template).toMatchObject({
      key: 'support.reply.admin',
      status: 'draft',
      version: 1,
    });

    const preview = await request(app)
      .post(`/v1/admin/notification-templates/${firstId}/preview`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ payload: { customerName: 'Tendai', message: 'We fixed it.' } })
      .expect(httpStatus.OK);
    expect(preview.body.preview).toMatchObject({
      subject: 'Hello Tendai',
      text: 'Message: We fixed it.',
      status: 'draft',
    });
    const unpublished = await request(app)
      .post(`/v1/admin/notification-templates/${firstId}/resend`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ recipient: 'traveller@example.com', payload: { customerName: 'Tendai', message: 'Draft send' } })
      .expect(httpStatus.CONFLICT);
    expect(unpublished.body.errorCode).toBe('NOTIFICATION_TEMPLATE_NOT_PUBLISHED');

    const published = await request(app)
      .post(`/v1/admin/notification-templates/${firstId}/publish`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(published.body.template.status).toBe('published');
    expect(published.body.template.publishedAt).toBeTruthy();

    const resolved = await templateResolver.resolveTemplate({
      templateKey: 'support.reply.admin',
      channel: 'email',
      payload: { customerName: 'Tendai', message: 'Published copy' },
    });
    expect(resolved).toMatchObject({
      source: 'database',
      version: 1,
      subject: 'Hello Tendai',
      text: 'Message: Published copy',
    });

    const resent = await request(app)
      .post(`/v1/admin/notification-templates/${firstId}/resend`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ recipient: 'traveller@example.com', payload: { customerName: 'Tendai', message: 'Resent copy' } })
      .expect(httpStatus.ACCEPTED);
    expect(resent.body.notification).toMatchObject({
      type: 'system.generic',
      channel: 'email',
      recipient: 'traveller@example.com',
      template: 'support.reply.admin',
      status: 'pending',
      respectPreferences: false,
    });
    expect(await Notification.countDocuments({ template: 'support.reply.admin' })).toBe(1);

    await request(app)
      .patch(`/v1/admin/notification-templates/${firstId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ text: 'Changed' })
      .expect(httpStatus.CONFLICT);

    const second = await createTemplate({ text: 'Second version: {{message}}' }).expect(httpStatus.CREATED);
    expect(second.body.template).toMatchObject({ version: 2, status: 'draft' });
    await request(app)
      .post(`/v1/admin/notification-templates/${second.body.template.id}/publish`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect((await NotificationTemplate.findById(firstId)).status).toBe('archived');
    expect(await AuditEvent.countDocuments({ action: 'notification_template.published' })).toBe(2);
    expect(await AuditEvent.countDocuments({ action: 'notification_template.archived' })).toBe(1);

    const archived = await request(app)
      .post(`/v1/admin/notification-templates/${second.body.template.id}/archive`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(archived.body.template.status).toBe('archived');

    const list = await request(app)
      .get('/v1/admin/notification-templates')
      .query({ key: 'support.reply.admin' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(list.body.templates.totalResults).toBe(2);
  });

  test('template resend recovers by its stable domain dedupe key after middleware state loss', async () => {
    await insertUsers([admin]);
    const created = await createTemplate({ key: 'support.reply.idempotent' }).expect(httpStatus.CREATED);
    const templateId = created.body.template.id;
    await request(app)
      .post(`/v1/admin/notification-templates/${templateId}/publish`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const key = 'data2-template-resend-key';
    const send = () =>
      request(app)
        .post(`/v1/admin/notification-templates/${templateId}/resend`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .set('Idempotency-Key', key)
        .send({ recipient: 'traveller@example.com', payload: { customerName: 'Tendai', message: 'Resend me' } });
    const first = await send().expect(httpStatus.ACCEPTED);
    await IdempotencyKey.deleteMany({ key });
    const second = await send().expect(httpStatus.ACCEPTED);
    expect(second.body.notification.id).toBe(first.body.notification.id);
    expect(await Notification.countDocuments({ template: 'support.reply.idempotent' })).toBe(1);
  });

  test('validates publishing requirements and permissions', async () => {
    await insertUsers([admin, userOne]);
    const noSubject = await createTemplate({ key: 'support.reply.no-subject', subject: null }).expect(httpStatus.CREATED);
    const failed = await request(app)
      .post(`/v1/admin/notification-templates/${noSubject.body.template.id}/publish`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(failed.body.errorCode).toBe('NOTIFICATION_TEMPLATE_INVALID');

    await request(app)
      .get('/v1/admin/notification-templates')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
  });
});
