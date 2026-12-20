const crypto = require('crypto');
const request = require('supertest');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, CreditNote, Invoice, InvoiceShareLink } = require('../../src/models');
const { insertUsers, admin, userOne, userTwo } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const makeInvoice = async (user, suffix = 'ONE') => {
  const booking = new mongoose.Types.ObjectId();
  return Invoice.create({
    invoiceNumber: `INV-TRAVELLER-${suffix}`,
    booking,
    user: user._id,
    currency: 'USD',
    status: 'partially_credited',
    subtotalMinor: 10000,
    discountMinor: 0,
    totalMinor: 10000,
    amountPaidMinor: 0,
    creditedMinor: 1000,
    balanceMinor: 9000,
    lines: [
      {
        description: 'Victoria Falls tour',
        quantity: 2,
        unitAmountMinor: 5000,
        totalMinor: 10000,
        kind: 'service',
      },
    ],
    billingName: user.username,
    billingEmail: user.email,
    issuedAt: new Date('2026-01-10T10:00:00.000Z'),
    dueAt: new Date('2026-01-24T10:00:00.000Z'),
  });
};

describe('Traveller invoices', () => {
  let invoice;

  beforeEach(async () => {
    await insertUsers([admin, userOne, userTwo]);
    invoice = await makeInvoice(userOne, 'ONE');
    await CreditNote.create({
      creditNoteNumber: 'CN-TRAVELLER-ONE',
      invoice: invoice._id,
      booking: invoice.booking,
      user: userOne._id,
      currency: 'USD',
      amountMinor: 1000,
      reason: 'Partial correction',
      status: 'issued',
    });
    const secondInvoice = await makeInvoice(userTwo, 'TWO');
    await CreditNote.create({
      creditNoteNumber: 'CN-SECOND',
      invoice: secondInvoice._id,
      booking: secondInvoice.booking,
      user: userTwo._id,
      currency: 'USD',
      amountMinor: 1000,
      reason: 'Internal reason',
      status: 'issued',
    });
  });

  test('lists and returns only the caller-owned invoice projection', async () => {
    const list = await request(app)
      .get('/v1/users/me/invoices')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(list.headers['cache-control']).toBe('private, no-store');
    expect(list.body.invoices.totalResults).toBe(1);
    expect(list.body.invoices.results[0]).toMatchObject({
      invoiceNumber: 'INV-TRAVELLER-ONE',
      status: 'partially_credited',
      billingEmail: userOne.email,
      balanceMinor: 9000,
    });
    expect(list.body.invoices.results[0]).not.toHaveProperty('createdBy');
    expect(list.body.invoices.results[0]).not.toHaveProperty('metadata');

    const detail = await request(app)
      .get(`/v1/users/me/invoices/${invoice._id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(detail.body.invoice).toMatchObject({
      invoiceNumber: 'INV-TRAVELLER-ONE',
      lines: [{ description: 'Victoria Falls tour', totalMinor: 10000 }],
      creditNotes: [
        {
          creditNoteNumber: 'CN-TRAVELLER-ONE',
          amountMinor: 1000,
          reason: 'Partial correction',
        },
      ],
    });
    expect(detail.body.invoice).not.toHaveProperty('user');
    expect(detail.body.invoice.creditNotes[0]).not.toHaveProperty('booking');

    await request(app).get(`/v1/users/me/invoices/${invoice._id}`).expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .get(`/v1/users/me/invoices/${invoice._id}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
  });

  test('creates a high-entropy share link and serves a redacted public invoice', async () => {
    const created = await request(app)
      .post(`/v1/users/me/invoices/${invoice._id}/share-links`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({})
      .expect(httpStatus.CREATED);
    const { shareLink } = created.body;
    expect(shareLink).toMatchObject({
      invoiceId: invoice._id.toString(),
      active: true,
      revokedAt: null,
    });
    expect(shareLink.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(shareLink).not.toHaveProperty('tokenHash');
    expect(shareLink.expiresAt > new Date().toISOString()).toBe(true);
    const stored = await InvoiceShareLink.findById(shareLink.id);
    expect(stored.tokenHash).toBe(crypto.createHash('sha256').update(shareLink.token).digest('hex'));

    const publicView = await request(app).get(`/v1/public/invoices/${shareLink.token}`).expect(httpStatus.OK);
    expect(publicView.headers['cache-control']).toBe('no-store');
    expect(publicView.headers['referrer-policy']).toBe('no-referrer');
    expect(publicView.body.invoice).toMatchObject({
      invoiceNumber: 'INV-TRAVELLER-ONE',
      status: 'partially_credited',
      billingName: userOne.username,
      totalMinor: 10000,
      balanceMinor: 9000,
      creditNotes: [{ creditNoteNumber: 'CN-TRAVELLER-ONE', amountMinor: 1000 }],
    });
    expect(publicView.body.invoice).not.toHaveProperty('billingEmail');
    expect(publicView.body.invoice).not.toHaveProperty('id');
    expect(publicView.body.invoice).not.toHaveProperty('booking');
    expect(publicView.body.invoice).not.toHaveProperty('user');
    expect(publicView.body.invoice.creditNotes[0]).not.toHaveProperty('id');
    expect(publicView.body.share.expiresAt).toBe(shareLink.expiresAt);

    await request(app).get('/v1/public/invoices/not-a-real-token').expect(httpStatus.NOT_FOUND);

    await Invoice.updateOne({ _id: invoice._id }, { $set: { status: 'void', voidedAt: new Date() } });
    const voidView = await request(app).get(`/v1/public/invoices/${shareLink.token}`).expect(httpStatus.OK);
    expect(voidView.body.invoice.status).toBe('void');
  });

  test('lists, expires, and revokes owned links without exposing them to another user', async () => {
    const created = await request(app)
      .post(`/v1/users/me/invoices/${invoice._id}/share-links`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ expiresInDays: 7 })
      .expect(httpStatus.CREATED);
    const { shareLink } = created.body;

    const listed = await request(app)
      .get(`/v1/users/me/invoices/${invoice._id}/share-links`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(listed.body.results).toHaveLength(1);
    expect(listed.body.results[0]).toMatchObject({ id: shareLink.id, invoiceId: invoice._id.toString(), active: true });
    expect(listed.body.results[0]).not.toHaveProperty('token');
    expect(listed.body.results[0]).not.toHaveProperty('tokenHash');

    await request(app)
      .get(`/v1/users/me/invoices/${invoice._id}/share-links`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    await request(app)
      .post(`/v1/users/me/invoices/${invoice._id}/share-links`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({})
      .expect(httpStatus.NOT_FOUND);

    await request(app)
      .delete(`/v1/users/me/invoices/${invoice._id}/share-links/${shareLink.id}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);

    const revoked = await request(app)
      .delete(`/v1/users/me/invoices/${invoice._id}/share-links/${shareLink.id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.NO_CONTENT);
    expect(revoked.text).toBe('');
    await request(app).get(`/v1/public/invoices/${shareLink.token}`).expect(httpStatus.NOT_FOUND);
    expect(await AuditEvent.countDocuments({ action: 'invoice.share_created' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'invoice.share_revoked' })).toBe(1);

    const expired = await request(app)
      .post(`/v1/users/me/invoices/${invoice._id}/share-links`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ expiresInDays: 1 })
      .expect(httpStatus.CREATED);
    await InvoiceShareLink.updateOne({ _id: expired.body.shareLink.id }, { $set: { expiresAt: new Date(0) } });
    await request(app).get(`/v1/public/invoices/${expired.body.shareLink.token}`).expect(httpStatus.NOT_FOUND);
  });

  test('validates share expiry bounds and rejects unrelated invoices', async () => {
    const tooLong = await request(app)
      .post(`/v1/users/me/invoices/${invoice._id}/share-links`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ expiresInDays: 91 })
      .expect(httpStatus.BAD_REQUEST);
    expect(tooLong.body.errorCode).toBe('VALIDATION_ERROR');

    const missing = await request(app)
      .post('/v1/users/me/invoices/507f1f77bcf86cd799439011/share-links')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({})
      .expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('INVOICE_NOT_FOUND');
  });
});
