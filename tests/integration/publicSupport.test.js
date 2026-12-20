const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Notification, SupportMessage, SupportTicket } = require('../../src/models');
const { insertUsers, admin, userOne, userTwo } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken, userTwoAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createGuestTicket = (overrides = {}) =>
  request(app)
    .post('/v1/support/tickets')
    .send({
      subject: 'Question about my booking',
      category: 'booking',
      message: 'Please help me with my upcoming tour.',
      name: 'Guest Traveller',
      email: 'guest@example.com',
      ...overrides,
    });

describe('Public support intake and workflow', () => {
  beforeEach(async () => {
    await insertUsers([admin, userOne, userTwo]);
  });

  test('creates a guest ticket, returns a scoped access token, and queues an acknowledgement', async () => {
    const created = await createGuestTicket({ status: 'closed', assignee: admin._id }).expect(httpStatus.CREATED);
    const { ticket, accessToken } = created.body;

    expect(ticket).toMatchObject({
      reference: expect.stringMatching(/^SUP-\d{8}-[A-F0-9]{10}$/),
      subject: 'Question about my booking',
      category: 'booking',
      status: 'new',
      requester: { name: 'Guest Traveller' },
      messages: [{ direction: 'inbound', channel: 'website', body: 'Please help me with my upcoming tour.' }],
    });
    expect(ticket).not.toHaveProperty('assignee');
    expect(ticket).not.toHaveProperty('priority');
    expect(accessToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);

    const stored = await SupportTicket.findById(ticket.id).select(
      '+accessTokenHash +accessTokenExpiresAt +accessTokenIssuedAt'
    );
    expect(stored.status).toBe('new');
    expect(stored.assignee).toBeNull();
    expect(stored.accessTokenHash).not.toBe(accessToken);
    expect(stored.accessTokenHash).toHaveLength(64);
    expect(stored.accessTokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(stored.user).toBeNull();

    const notification = await Notification.findOne({ type: 'support.ticket_received' });
    expect(notification).toMatchObject({ recipient: 'guest@example.com', status: 'pending' });
    expect(notification.payload.ticketReference).toBe(ticket.reference);
    expect(notification.payload.accessUrl).toContain(`#token=${encodeURIComponent(accessToken)}`);
    expect(await SupportMessage.countDocuments({ ticket: ticket.id })).toBe(1);
    const event = await AuditEvent.findOne({ action: 'support.ticket_created' });
    expect(event.actorId).toBeNull();
    expect(event.metadata.reference).toBe(ticket.reference);
  });

  test('authorises guest access by the ticket token and allows a public follow-up', async () => {
    const created = await createGuestTicket().expect(httpStatus.CREATED);
    const { ticket, accessToken } = created.body;

    await request(app).get(`/v1/support/tickets/${ticket.id}`).expect(httpStatus.NOT_FOUND);
    await request(app)
      .get(`/v1/support/tickets/${ticket.id}`)
      .set('X-Support-Access-Token', 'not-the-token')
      .expect(httpStatus.NOT_FOUND);

    const visible = await request(app)
      .get(`/v1/support/tickets/${ticket.id}`)
      .set('X-Support-Access-Token', accessToken)
      .expect(httpStatus.OK);
    expect(visible.body.ticket).toMatchObject({ id: ticket.id, status: 'new' });
    expect(visible.body.ticket.messages).toHaveLength(1);

    const replied = await request(app)
      .post(`/v1/support/tickets/${ticket.id}/messages`)
      .set('X-Support-Access-Token', accessToken)
      .send({ body: 'I can share the booking date.' })
      .expect(httpStatus.CREATED);
    expect(replied.body.message).toMatchObject({
      direction: 'inbound',
      channel: 'website',
      body: 'I can share the booking date.',
    });
    expect(replied.body.ticket.status).toBe('open');
    expect(replied.body.ticket.messages).toHaveLength(2);
    expect((await SupportTicket.findById(ticket.id)).lastInboundAt).toBeTruthy();

    await SupportTicket.updateOne({ _id: ticket.id }, { $set: { accessTokenExpiresAt: new Date(0) } });
    await request(app)
      .get(`/v1/support/tickets/${ticket.id}`)
      .set('X-Support-Access-Token', accessToken)
      .expect(httpStatus.NOT_FOUND);
  });

  test('links signed-in intake through the session and enforces ownership', async () => {
    const created = await request(app)
      .post('/v1/support/tickets')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ subject: 'My account question', category: 'account', message: 'I need account help.' })
      .expect(httpStatus.CREATED);

    expect(created.body.accessToken).toBeUndefined();
    expect(created.body.ticket.requester.name).toBe(userOne.username);
    const stored = await SupportTicket.findById(created.body.ticket.id);
    expect(stored.user.toString()).toBe(userOne._id.toHexString());
    expect(stored.requester.email).toBe(userOne.email);

    await request(app)
      .get(`/v1/support/tickets/${created.body.ticket.id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    await request(app)
      .get(`/v1/support/tickets/${created.body.ticket.id}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
  });

  test('runs assignment, priority, and status transitions with optimistic checks', async () => {
    const created = await createGuestTicket().expect(httpStatus.CREATED);
    const ticketId = created.body.ticket.id;

    const updated = await request(app)
      .patch(`/v1/admin/support-tickets/${ticketId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ assigneeId: admin._id.toString(), priority: 'high', status: 'open', expectedStatus: 'new' })
      .expect(httpStatus.OK);
    expect(updated.body.ticket).toMatchObject({ status: 'open', priority: 'high' });
    expect(updated.body.ticket.assignee.toString()).toBe(admin._id.toHexString());
    expect(await AuditEvent.countDocuments({ action: 'support.ticket_assigned' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'support.ticket_priority_changed' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'support.ticket_status_changed' })).toBe(1);

    const stale = await request(app)
      .patch(`/v1/admin/support-tickets/${ticketId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'pending', expectedStatus: 'new' })
      .expect(httpStatus.CONFLICT);
    expect(stale.body.errorCode).toBe('SUPPORT_TICKET_STALE');

    const invalidAssignee = await request(app)
      .patch(`/v1/admin/support-tickets/${ticketId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ assigneeId: userOne._id.toString() })
      .expect(httpStatus.BAD_REQUEST);
    expect(invalidAssignee.body.errorCode).toBe('SUPPORT_ASSIGNEE_INVALID');

    await request(app)
      .patch(`/v1/admin/support-tickets/${ticketId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'resolved', expectedStatus: 'open' })
      .expect(httpStatus.OK);
    expect((await SupportTicket.findById(ticketId)).resolvedAt).toBeTruthy();

    const reopened = await request(app)
      .post(`/v1/support/tickets/${ticketId}/messages`)
      .set('X-Support-Access-Token', created.body.accessToken)
      .send({ body: 'The issue is still happening.' })
      .expect(httpStatus.CREATED);
    expect(reopened.body.ticket.status).toBe('open');

    await request(app)
      .patch(`/v1/admin/support-tickets/${ticketId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'closed', expectedStatus: 'open' })
      .expect(httpStatus.OK);
    const closedReply = await request(app)
      .post(`/v1/support/tickets/${ticketId}/messages`)
      .set('X-Support-Access-Token', created.body.accessToken)
      .send({ body: 'One more thing.' })
      .expect(httpStatus.CONFLICT);
    expect(closedReply.body.errorCode).toBe('SUPPORT_TICKET_CLOSED');
  });

  test('filters staff lists by category and requires the workflow permission', async () => {
    await createGuestTicket({ category: 'payment' }).expect(httpStatus.CREATED);
    await createGuestTicket({ subject: 'A tour question', category: 'tour' }).expect(httpStatus.CREATED);

    const filtered = await request(app)
      .get('/v1/admin/support-tickets')
      .query({ category: 'payment' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(filtered.body.tickets.totalResults).toBe(1);
    expect(filtered.body.tickets.results[0].category).toBe('payment');

    const ticketId = filtered.body.tickets.results[0].id;
    await request(app)
      .patch(`/v1/admin/support-tickets/${ticketId}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ priority: 'urgent' })
      .expect(httpStatus.FORBIDDEN);
  });

  test('requires guest email, validates input, and bounds public submissions per email', async () => {
    const missingEmail = await createGuestTicket({ email: '' }).expect(httpStatus.BAD_REQUEST);
    expect(missingEmail.body.errorCode).toBe('SUPPORT_EMAIL_REQUIRED');
    const badCategory = await createGuestTicket({ category: 'not-a-category' }).expect(httpStatus.BAD_REQUEST);
    expect(badCategory.body.errorCode).toBe('VALIDATION_ERROR');

    await SupportTicket.insertMany(
      Array.from({ length: 10 }, (_, index) => ({
        reference: `SUP-LIMIT-${index}`,
        subject: 'Recent question',
        requester: { email: 'guest@example.com' },
        createdAt: new Date(),
      }))
    );
    const limited = await createGuestTicket().expect(httpStatus.TOO_MANY_REQUESTS);
    expect(limited.body.errorCode).toBe('SUPPORT_RATE_LIMITED');
  });
});
