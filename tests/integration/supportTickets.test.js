const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Notification, SupportMessage, SupportTicket } = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Support ticket inspection', () => {
  let ticket;

  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    ticket = await SupportTicket.create({
      reference: 'SUP-1001',
      source: 'contact',
      subject: 'Question about my booking',
      status: 'open',
      priority: 'high',
      requester: { name: 'Tendai Traveller', email: userOne.email, phone: '+263771234567' },
      user: userOne._id,
      assignee: admin._id,
      tags: ['booking'],
      lastMessageAt: new Date(),
    });
    await SupportMessage.create([
      {
        ticket: ticket._id,
        direction: 'inbound',
        channel: 'website',
        body: 'Can you help with my booking?',
        from: userOne.email,
      },
      {
        ticket: ticket._id,
        direction: 'outbound',
        channel: 'email',
        body: 'We are looking into it now.',
        author: admin._id,
        to: userOne.email,
        sentAt: new Date(),
      },
    ]);
    await SupportTicket.create({
      reference: 'SUP-1002',
      subject: 'Closed ticket',
      status: 'closed',
      requester: { email: 'other@example.com' },
    });
  });

  test('lists tickets with filters, assignment, counts, and last-message previews', async () => {
    const res = await request(app)
      .get('/v1/admin/support-tickets')
      .query({ status: 'open', email: userOne.email })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.tickets.totalResults).toBe(1);
    expect(res.body.tickets.results[0]).toMatchObject({
      reference: 'SUP-1001',
      status: 'open',
      priority: 'high',
      messageCount: 2,
      lastMessage: { direction: 'outbound', body: 'We are looking into it now.' },
    });
    expect(res.body.tickets.results[0].assignee).toMatchObject({ email: admin.email });
  });

  test('returns a ticket thread with paginated messages', async () => {
    const firstPage = await request(app)
      .get(`/v1/admin/support-tickets/${ticket._id}`)
      .query({ messagesLimit: 1 })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(firstPage.body.ticket).toMatchObject({ reference: 'SUP-1001' });
    expect(firstPage.body.ticket.user).toMatchObject({ id: userOne._id.toHexString() });
    expect(firstPage.body.messages).toMatchObject({
      page: 1,
      limit: 1,
      totalResults: 2,
      totalPages: 2,
    });
    expect(firstPage.body.messages.results[0].direction).toBe('inbound');

    const secondPage = await request(app)
      .get(`/v1/admin/support-tickets/${ticket._id}`)
      .query({ messagesPage: 2, messagesLimit: 1 })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(secondPage.body.messages.results[0]).toMatchObject({
      direction: 'outbound',
      body: 'We are looking into it now.',
    });
  });

  test('requires read permission and returns 404 for an unknown ticket', async () => {
    await request(app)
      .get('/v1/admin/support-tickets')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    const missing = await request(app)
      .get('/v1/admin/support-tickets/507f1f77bcf86cd799439011')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('SUPPORT_TICKET_NOT_FOUND');
  });

  test('queues a customer reply, updates ticket status, and audits the response', async () => {
    const res = await request(app)
      .post(`/v1/admin/support-tickets/${ticket._id}/reply`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ body: 'Your booking has been updated.' })
      .expect(httpStatus.CREATED);
    expect(res.body.message).toMatchObject({
      direction: 'outbound',
      channel: 'email',
      visibility: 'customer',
      body: 'Your booking has been updated.',
    });
    expect(res.body.notification).toMatchObject({
      type: 'support.reply',
      recipient: userOne.email,
      template: 'support.reply',
      status: 'pending',
      respectPreferences: false,
    });
    expect(res.body.ticket.status).toBe('pending');

    const notification = await Notification.findById(res.body.notification.id);
    expect(notification.user.toString()).toBe(userOne._id.toHexString());
    expect(await SupportMessage.countDocuments({ ticket: ticket._id, direction: 'outbound' })).toBe(2);
    expect(await AuditEvent.countDocuments({ action: 'support.reply_sent' })).toBe(1);
    expect((await SupportTicket.findById(ticket._id)).firstResponseAt).toBeTruthy();
  });

  test('does not reply to closed tickets and requires the reply permission', async () => {
    const closed = await SupportTicket.findOne({ reference: 'SUP-1002' });
    const conflict = await request(app)
      .post(`/v1/admin/support-tickets/${closed._id}/reply`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ body: 'Late reply' })
      .expect(httpStatus.CONFLICT);
    expect(conflict.body.errorCode).toBe('SUPPORT_TICKET_CLOSED');

    await request(app)
      .post(`/v1/admin/support-tickets/${ticket._id}/reply`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ body: 'Self-service reply' })
      .expect(httpStatus.FORBIDDEN);
  });
});
