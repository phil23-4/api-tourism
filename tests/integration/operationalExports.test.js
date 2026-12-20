const request = require('supertest');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Booking, ExportJob, Payment, Payout, Review, Role, User } = require('../../src/models');
const exportService = require('../../src/services/export.service');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const OPERATIONAL_KINDS = [
  'operations.bookings',
  'operations.payments',
  'operations.payouts',
  'operations.people',
  'operations.reviews',
];

const EXPECTED_HEADERS = {
  'operations.bookings':
    'id,user,tour,status,paymentStatus,refundStatus,currency,partySize,unitPriceMinor,totalPriceMinor,subtotalMinor,promoDiscountMinor,giftCardCreditMinor,amountDueMinor,paidAmountMinor,refundAmountMinor,departureDate,createdAt,confirmedAt,cancelledAt,completedAt,paidAt,fullyPaidAt',
  'operations.payments':
    'id,reference,booking,user,provider,method,currency,amountMinor,receivedAmountMinor,refundedAmountMinor,capturedAmountMinor,status,purpose,providerPaymentId,paidAt,failedAt,cancelledAt,createdAt',
  'operations.payouts':
    'id,reference,recipient,booking,requestedBy,amountMinor,currency,provider,providerTransferId,status,processedAt,createdAt',
  'operations.people': 'id,username,email,role,isEmailVerified,active,createdAt',
  'operations.reviews': 'id,user,authorUsername,rating,review,tour,attraction,status,reportedCount,moderatedAt,createdAt',
};

const createExport = (kind, token = adminAccessToken) =>
  request(app).post('/v1/admin/exports').set('Authorization', `Bearer ${token}`).send({ kind, format: 'csv', filters: {} });

const createOperationalFixtures = async () => {
  const booking = await Booking.create({
    user: userOne._id,
    tour: new mongoose.Types.ObjectId(),
    departureDate: new Date('2026-04-01T08:00:00.000Z'),
    partySize: 2,
    unitPriceMinor: 1000,
    totalPriceMinor: 2000,
    currency: 'USD',
    status: 'confirmed',
    paymentStatus: 'paid',
    cancellationPolicy: { freeCancellationHours: 24, refundPercentage: 100 },
  });
  const payment = await Payment.create({
    reference: 'PAY-OPERATIONS-1',
    booking: booking._id,
    user: userOne._id,
    provider: 'stripe',
    currency: 'USD',
    amountMinor: 2000,
    receivedAmountMinor: 2000,
    status: 'succeeded',
    active: false,
    providerPaymentId: 'pi_operations_1',
    authorizationCode: 'AUTH-INTERNAL-ONLY',
    metadata: { secret: 'METADATA-INTERNAL-ONLY' },
  });
  const payout = await Payout.create({
    reference: 'PO-OPERATIONS-1',
    recipient: userOne._id,
    booking: booking._id,
    amountMinor: 1000,
    currency: 'USD',
    provider: 'manual',
    status: 'paid',
    processedAt: new Date('2026-04-02T08:00:00.000Z'),
    notes: 'PAYOUT-INTERNAL-NOTE',
  });
  const review = await Review.create({
    review: 'A clearly written review for export.',
    rating: 5,
    user: userOne._id,
    tour: new mongoose.Types.ObjectId(),
    authorSnapshot: { username: userOne.username },
    status: 'flagged',
    moderationReason: 'MODERATION-INTERNAL-NOTE',
    moderatedBy: admin._id,
    moderatedAt: new Date('2026-04-03T08:00:00.000Z'),
  });
  return { booking, payment, payout, review };
};

describe('Operational exports', () => {
  test('lists the operational exporters with schema metadata', async () => {
    await insertUsers([admin]);

    const res = await request(app)
      .get('/v1/admin/exports/exporters')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const byKind = Object.fromEntries(res.body.exporters.map((entry) => [entry.kind, entry]));
    expect(res.body.exporters.map((entry) => entry.kind)).toEqual(expect.arrayContaining(OPERATIONAL_KINDS));
    OPERATIONAL_KINDS.forEach((kind) => {
      expect(byKind[kind]).toMatchObject({ formats: ['csv', 'jsonl'], schemaVersion: 1 });
      expect(byKind[kind].permission).toBe(byKind[kind].readPermission);
    });
    expect(byKind['operations.people']).toMatchObject({
      permission: 'people.read',
      readPermission: 'people.read',
    });
  });

  test('streams the five operational files with explicit safe columns only', async () => {
    await insertUsers([admin, userOne]);
    const { booking, review } = await createOperationalFixtures();
    const storedUser = await User.findById(userOne._id).select('+password').lean();
    expect(storedUser.password).toBeTruthy();

    const created = await Promise.all(OPERATIONAL_KINDS.map((kind) => createExport(kind).expect(httpStatus.ACCEPTED)));
    await exportService.processQueued(10);

    const downloads = await Promise.all(
      created.map((response) =>
        request(app)
          .get(`/v1/admin/exports/${response.body.exportJob.id}/download`)
          .set('Authorization', `Bearer ${adminAccessToken}`)
          .expect(httpStatus.OK)
      )
    );
    const content = Object.fromEntries(OPERATIONAL_KINDS.map((kind, index) => [kind, downloads[index].text]));

    OPERATIONAL_KINDS.forEach((kind) => {
      expect(content[kind].split('\n')[0]).toBe(EXPECTED_HEADERS[kind]);
    });
    expect(content['operations.bookings']).toContain(booking._id.toString());
    expect(content['operations.payments']).toContain('PAY-OPERATIONS-1');
    expect(content['operations.payments']).toContain('pi_operations_1');
    expect(content['operations.payouts']).toContain('PO-OPERATIONS-1');
    expect(content['operations.people']).toContain(userOne.email);
    expect(content['operations.people']).toContain(userOne.role);
    const peopleRow = content['operations.people'].split('\n').find((line) => line.includes(userOne.email));
    expect(peopleRow).toContain(',user,false,true,');
    expect(content['operations.reviews']).toContain(review.review);

    expect(content['operations.payments']).not.toContain('AUTH-INTERNAL-ONLY');
    expect(content['operations.payments']).not.toContain('METADATA-INTERNAL-ONLY');
    expect(content['operations.payments']).not.toContain('authorizationCode');
    expect(content['operations.payouts']).not.toContain('PAYOUT-INTERNAL-NOTE');
    expect(content['operations.people']).not.toContain(storedUser.password);
    expect(content['operations.people']).not.toContain('notificationPreferences');
    expect(content['operations.reviews']).not.toContain('MODERATION-INTERNAL-NOTE');
    expect(content['operations.reviews']).not.toContain('moderationReason');
  });

  test('filters catalogue, list, metadata, and download access by exporter read permission', async () => {
    await Role.create({
      key: 'bookingExporter',
      name: 'Booking exporter',
      permissions: ['exports.read', 'exports.create', 'exports.download', 'bookings.read'],
    });
    await insertUsers([admin, { ...userOne, role: 'bookingExporter' }]);
    const { booking } = await createOperationalFixtures();

    const bookingJob = await createExport('operations.bookings').expect(httpStatus.ACCEPTED);
    const paymentJob = await createExport('operations.payments').expect(httpStatus.ACCEPTED);
    await exportService.processQueued(10);

    const catalogue = await request(app)
      .get('/v1/admin/exports/exporters')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    const catalogueKinds = catalogue.body.exporters.map((entry) => entry.kind);
    expect(catalogueKinds).toContain('operations.bookings');
    expect(catalogueKinds).not.toContain('operations.payments');
    expect(catalogueKinds).not.toContain('accounting.ledger');

    const listed = await request(app)
      .get('/v1/admin/exports')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(listed.body.exports.results.map((job) => job.id)).toEqual([bookingJob.body.exportJob.id]);

    await request(app)
      .get(`/v1/admin/exports/${paymentJob.body.exportJob.id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .get(`/v1/admin/exports/${paymentJob.body.exportJob.id}/download`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .post('/v1/admin/exports')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ kind: 'operations.payments', format: 'csv', filters: {} })
      .expect(httpStatus.FORBIDDEN);

    const ownDownload = await request(app)
      .get(`/v1/admin/exports/${bookingJob.body.exportJob.id}/download`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(ownDownload.text).toContain(booking._id.toString());

    await Role.updateOne({ key: 'bookingExporter' }, { $set: { permissions: ['exports.read', 'exports.download'] } });
    const revoked = await request(app)
      .get(`/v1/admin/exports/${bookingJob.body.exportJob.id}/download`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    expect(revoked.body.errorCode).toBe('PERMISSION_DENIED');
  });

  test('validates exporter filters and applies them to the streamed rows', async () => {
    await insertUsers([admin, userOne]);
    const { booking } = await createOperationalFixtures();
    const cancelled = await Booking.create({
      user: userOne._id,
      tour: new mongoose.Types.ObjectId(),
      departureDate: new Date('2026-04-05T08:00:00.000Z'),
      partySize: 1,
      unitPriceMinor: 1000,
      totalPriceMinor: 1000,
      currency: 'USD',
      status: 'cancelled',
      paymentStatus: 'unpaid',
      cancellationPolicy: { freeCancellationHours: 24, refundPercentage: 0 },
    });

    const invalid = await request(app)
      .post('/v1/admin/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({
        kind: 'operations.bookings',
        format: 'csv',
        filters: { from: '2026-02-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' },
      })
      .expect(httpStatus.BAD_REQUEST);
    expect(invalid.body.errorCode).toBe('INVALID_EXPORT_FILTERS');

    const badStatus = await request(app)
      .post('/v1/admin/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ kind: 'operations.bookings', format: 'csv', filters: { status: 'not-a-booking-status' } })
      .expect(httpStatus.BAD_REQUEST);
    expect(badStatus.body.errorCode).toBe('INVALID_EXPORT_FILTERS');

    const filtered = await request(app)
      .post('/v1/admin/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ kind: 'operations.bookings', format: 'csv', filters: { status: 'cancelled' } })
      .expect(httpStatus.ACCEPTED);
    await exportService.processQueued(10);
    const download = await request(app)
      .get(`/v1/admin/exports/${filtered.body.exportJob.id}/download`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(download.text).toContain(cancelled._id.toString());
    expect(download.text).not.toContain(booking._id.toString());
  });

  test('hides unregistered export kinds from listings and denies their metadata', async () => {
    await insertUsers([admin]);
    const unregistered = await ExportJob.create({ kind: 'removed.kind', requestedBy: admin._id });
    const registered = await createExport('operations.bookings').expect(httpStatus.ACCEPTED);

    const list = await request(app)
      .get('/v1/admin/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const ids = list.body.exports.results.map((job) => job.id);
    expect(ids).toContain(registered.body.exportJob.id);
    expect(ids).not.toContain(unregistered._id.toString());

    await request(app)
      .get(`/v1/admin/exports/${unregistered._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .get('/v1/admin/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .query({ kind: 'removed.kind' })
      .expect(httpStatus.OK);
  });
});
