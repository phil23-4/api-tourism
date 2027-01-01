const request = require('supertest');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const {
  User,
  Profile,
  Booking,
  Payment,
  Invoice,
  Review,
  Favourite,
  Wishlist,
  Itinerary,
  RecentlyViewed,
  GuideProfile,
  SupportTicket,
  SupportMessage,
  Notification,
  ConsentRecord,
  PrivacyRequest,
  Token,
  AuditEvent,
} = require('../../src/models');
const { tokenTypes } = require('../../src/config/tokens');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');
const notificationService = require('../../src/services/notification.service');
const models = require('../../src/models');
const marketingConsentBackfill = require('../../migrations/20270101000100-backfill-marketing-consent');

setupTestDB();

const authHeader = (token) => ({ Authorization: `Bearer ${token}` });
const userAuth = authHeader(userOneAccessToken);
const otherUserAuth = authHeader(userTwoAccessToken);
const adminAuth = authHeader(adminAccessToken);
const DAY_MS = 24 * 60 * 60 * 1000;

const createProfile = (user, label = 'Primary') =>
  Profile.create({
    user: user._id,
    personal_info: { firstName: `Tendai-${label}`, lastName: 'Traveller', age: 34 },
    contact_details: { email: { personal: user.email }, phone: { mobile: '+263771234567' } },
    emergency_contacts: [{ name: 'Emergency Contact', relationship: 'Friend', phone: '+263771234568' }],
  });

const createOwnedData = async (user, label) => {
  const tourId = new mongoose.Types.ObjectId();
  const profile = await createProfile(user, label);
  const booking = await Booking.create({
    user: user._id,
    tour: tourId,
    departureDate: new Date('2027-03-01T08:00:00.000Z'),
    partySize: 2,
    unitPriceMinor: 1000,
    totalPriceMinor: 2000,
    currency: 'USD',
    status: 'completed',
    paymentStatus: 'paid',
    notes: `Private note ${label}`,
    cancellationPolicy: { freeCancellationHours: 24, refundPercentage: 100 },
  });
  const payment = await Payment.create({
    reference: `PAY-PRIVACY-${label}`,
    booking: booking._id,
    user: user._id,
    provider: 'stripe',
    currency: 'USD',
    amountMinor: 2000,
    receivedAmountMinor: 2000,
    status: 'succeeded',
    providerPaymentId: `pi_privacy_${label}`,
  });
  const invoice = await Invoice.create({
    invoiceNumber: `INV-PRIVACY-${label}`,
    booking: booking._id,
    user: user._id,
    currency: 'USD',
    status: 'issued',
    subtotalMinor: 2000,
    discountMinor: 0,
    totalMinor: 2000,
    amountPaidMinor: 2000,
    creditedMinor: 0,
    balanceMinor: 0,
    billingName: `${label} Billing`,
    billingEmail: user.email,
    lines: [
      {
        description: 'Tour booking',
        quantity: 1,
        unitAmountMinor: 2000,
        totalMinor: 2000,
        kind: 'service',
      },
    ],
  });
  const review = await Review.create({
    review: `A privacy review ${label}`,
    rating: 5,
    tour: tourId,
    user: user._id,
    authorSnapshot: { username: user.username },
  });
  const favourite = await Favourite.create({ user: user._id, targetType: 'tour', targetId: tourId });
  const wishlist = await Wishlist.create({
    user: user._id,
    name: `Wishlist ${label}`,
    nameKey: `wishlist-${label}`,
    items: [],
  });
  const itinerary = await Itinerary.create({
    user: user._id,
    name: `Itinerary ${label}`,
    nameKey: `itinerary-${label}`,
    items: [],
  });
  const recentlyViewed = await RecentlyViewed.create({ user: user._id, targetType: 'tour', targetId: tourId });
  const guideProfile = await GuideProfile.create({ user: user._id, displayName: `Guide ${label}` });
  const ticket = await SupportTicket.create({
    reference: `SUP-PRIVACY-${label}`,
    subject: 'Privacy support request',
    user: user._id,
    requester: { name: user.username, email: user.email, phone: '+263771234567' },
  });
  const message = await SupportMessage.create({
    ticket: ticket._id,
    direction: 'inbound',
    channel: 'website',
    visibility: 'customer',
    body: 'Please help with my account',
    from: user.email,
  });
  const notification = await Notification.create({
    type: 'announcement',
    channel: 'email',
    recipient: user.email,
    template: 'announcement',
    payload: { customerName: user.username },
    dedupeKey: `privacy:${label}`,
    user: user._id,
  });
  const sessionSecret = `refresh-secret-${label}`;
  await Token.create({
    token: sessionSecret,
    user: user._id,
    type: tokenTypes.REFRESH,
    expires: new Date(Date.now() + 60 * 60 * 1000),
  });
  return {
    profile,
    booking,
    payment,
    invoice,
    review,
    favourite,
    wishlist,
    itinerary,
    recentlyViewed,
    guideProfile,
    ticket,
    message,
    notification,
    sessionSecret,
  };
};

const createErasureRequest = (token, overrides = {}) =>
  request(app)
    .post('/v1/privacy/erasure-requests')
    .set(authHeader(token))
    .send({
      currentPassword: 'password1',
      confirm: true,
      reason: 'I want my account erased',
      ...overrides,
    });

describe('Privacy consents and data-subject requests', () => {
  test('backfills legacy marketing opt-ins into consent records idempotently', async () => {
    await insertUsers([userOne, userTwo]);
    await User.updateOne({ _id: userOne._id }, { $set: { 'notificationPreferences.marketing': true } });
    await marketingConsentBackfill.up({ models });
    await marketingConsentBackfill.up({ models });
    const records = await ConsentRecord.find({ purpose: 'marketing_email' }).lean();
    expect(records).toHaveLength(1);
    expect(String(records[0].user)).toBe(String(userOne._id));
    expect(records[0]).toMatchObject({
      status: 'granted',
      source: 'legacy_opt_in',
      policyVersion: 'legacy-opt-in',
    });
    expect(records[0].history).toHaveLength(1);
    expect(await ConsentRecord.countDocuments({ purpose: 'marketing_email' })).toBe(1);
  });

  test('lists and updates granular consent, mirrors marketing into notification preferences, and audits changes', async () => {
    await insertUsers([userOne, userTwo]);

    const initial = await request(app).get('/v1/privacy/consents').set(userAuth).expect(httpStatus.OK);
    expect(initial.body.policyVersion).toBe('2027-01-01');
    expect(initial.body.consents.map((consent) => consent.purpose)).toEqual([
      'marketing_email',
      'marketing_sms',
      'marketing_whatsapp',
    ]);
    expect(initial.body.consents.find((consent) => consent.purpose === 'marketing_email').status).toBe('withdrawn');

    const granted = await request(app)
      .put('/v1/privacy/consents/marketing_email')
      .set(userAuth)
      .send({ granted: true })
      .expect(httpStatus.OK);
    expect(granted.body.consent.status).toBe('granted');
    expect(granted.body.consent.history).toHaveLength(1);

    const userAfterGrant = await User.findById(userOne._id).select('notificationPreferences').lean();
    expect(userAfterGrant.notificationPreferences.marketing).toBe(true);

    await request(app)
      .put('/v1/privacy/consents/marketing_email')
      .set(userAuth)
      .send({ granted: true })
      .expect(httpStatus.OK);
    let record = await ConsentRecord.findOne({ user: userOne._id, purpose: 'marketing_email' });
    expect(record.history).toHaveLength(1);

    const withdrawn = await request(app)
      .put('/v1/privacy/consents/marketing_email')
      .set(userAuth)
      .send({ granted: false })
      .expect(httpStatus.OK);
    expect(withdrawn.body.consent.status).toBe('withdrawn');
    record = await ConsentRecord.findOne({ user: userOne._id, purpose: 'marketing_email' });
    expect(record.history.map((entry) => entry.status)).toEqual(['granted', 'withdrawn']);
    expect(record.source).toBe('account_settings');

    const userAfterWithdrawal = await User.findById(userOne._id).select('notificationPreferences').lean();
    expect(userAfterWithdrawal.notificationPreferences.marketing).toBe(false);
    const audits = await AuditEvent.find({ resourceType: 'consent_record', resourceId: record._id }).lean();
    expect(audits.map((event) => event.action)).toEqual(expect.arrayContaining(['consent.granted', 'consent.withdrawn']));

    await request(app)
      .put('/v1/privacy/consents/not_a_purpose')
      .set(userAuth)
      .send({ granted: true })
      .expect(httpStatus.BAD_REQUEST);
    await request(app)
      .put('/v1/privacy/consents/marketing_email')
      .set(userAuth)
      .send({ granted: 'yes' })
      .expect(httpStatus.BAD_REQUEST);

    const otherUser = await request(app).get('/v1/privacy/consents').set(otherUserAuth).expect(httpStatus.OK);
    expect(otherUser.body.consents.find((consent) => consent.purpose === 'marketing_email').status).toBe('withdrawn');
  });

  test('syncs consent when notification preferences or a signed unsubscribe link change', async () => {
    await insertUsers([userOne]);

    await request(app).patch('/v1/notifications/preferences').set(userAuth).send({ marketing: true }).expect(httpStatus.OK);
    let record = await ConsentRecord.findOne({ user: userOne._id, purpose: 'marketing_email' });
    expect(record).toMatchObject({ status: 'granted', source: 'notification_preferences' });

    const token = notificationService.createUnsubscribeToken(String(userOne._id), 'marketing');
    await request(app).post('/v1/notifications/unsubscribe').send({ token }).expect(httpStatus.OK);
    record = await ConsentRecord.findOne({ user: userOne._id, purpose: 'marketing_email' });
    expect(record).toMatchObject({ status: 'withdrawn', source: 'unsubscribe_link' });
    expect(record.history.map((entry) => entry.status)).toEqual(['granted', 'withdrawn']);

    const preferences = await request(app).get('/v1/notifications/preferences').set(userAuth).expect(httpStatus.OK);
    expect(preferences.body.preferences.marketing).toBe(false);
  });

  test('returns a comprehensive, self-only access export without credentials or other users data', async () => {
    await insertUsers([userOne, userTwo]);
    const owned = await createOwnedData(userOne, 'ONE');
    const other = await createOwnedData(userTwo, 'TWO');
    await request(app)
      .put('/v1/privacy/consents/marketing_email')
      .set(userAuth)
      .send({ granted: true })
      .expect(httpStatus.OK);

    const exported = await request(app)
      .post('/v1/privacy/access-requests')
      .set(userAuth)
      .send({ reason: 'Please send me my data' })
      .expect(httpStatus.CREATED);

    expect(exported.headers['cache-control']).toBe('private, no-store');
    expect(exported.headers['content-disposition']).toContain('attachment; filename="privacy-access-');
    expect(exported.body.request).toMatchObject({ type: 'access', status: 'completed' });

    const { data } = exported.body;
    expect(data.formatVersion).toBe('1.0');
    expect(data.subjectId).toBe(String(userOne._id));
    expect(data.account).toMatchObject({ email: userOne.email, username: userOne.username });
    expect(data.account.password).toBeUndefined();
    expect(data.profile.personal_info.firstName).toBe('Tendai-ONE');
    expect(data.bookings.map((entry) => String(entry._id))).toEqual([String(owned.booking._id)]);
    expect(data.payments.map((entry) => String(entry._id))).toEqual([String(owned.payment._id)]);
    expect(data.invoices.map((entry) => String(entry._id))).toEqual([String(owned.invoice._id)]);
    expect(data.reviews.map((entry) => String(entry._id))).toEqual([String(owned.review._id)]);
    expect(data.favourites).toHaveLength(1);
    expect(data.wishlists).toHaveLength(1);
    expect(data.itineraries).toHaveLength(1);
    expect(data.recentlyViewed).toHaveLength(1);
    expect(data.guideProfile.displayName).toBe('Guide ONE');
    expect(data.supportTickets).toHaveLength(1);
    expect(data.supportMessages).toHaveLength(1);
    expect(data.notifications).toHaveLength(1);
    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0].token).toBeUndefined();
    expect(data.consents.consents.find((consent) => consent.purpose === 'marketing_email').status).toBe('granted');
    expect(data.mfa).toBeNull();

    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain(owned.sessionSecret);
    expect(serialized).not.toContain('password1');
    expect(serialized).not.toContain(userTwo.email);
    expect(serialized).not.toContain(String(other.booking._id));
    expect(serialized).not.toContain(String(other.review._id));

    const storedRequest = await PrivacyRequest.findById(exported.body.request.id);
    expect(storedRequest.status).toBe('completed');
    expect(storedRequest.type).toBe('access');
    expect(storedRequest.exportFormatVersion).toBe('1.0');
    expect(storedRequest.dueAt.getTime() - storedRequest.requestedAt.getTime()).toBe(30 * DAY_MS);
    expect(storedRequest.expireAt.getTime() - storedRequest.requestedAt.getTime()).toBe(1095 * DAY_MS);
    const audit = await AuditEvent.findOne({
      action: 'privacy.access_requested',
      resourceId: storedRequest._id,
    }).lean();
    expect(audit).not.toBeNull();

    const listed = await request(app).get('/v1/privacy/requests').set(userAuth).expect(httpStatus.OK);
    expect(listed.body.requests.results.map((entry) => entry.id)).toEqual([exported.body.request.id]);
  });

  test('requires ownership and privacy permissions, and lets a user cancel only a pending erasure request', async () => {
    await insertUsers([userOne, userTwo, admin]);
    const wrongPassword = await createErasureRequest(userOneAccessToken, { currentPassword: 'wrong-password' });
    expect(wrongPassword.status).toBe(httpStatus.UNAUTHORIZED);
    const missingConfirmation = await createErasureRequest(userOneAccessToken, { confirm: false });
    expect(missingConfirmation.status).toBe(httpStatus.BAD_REQUEST);

    const created = await createErasureRequest(userOneAccessToken).expect(httpStatus.ACCEPTED);
    expect(created.body.request).toMatchObject({ type: 'erasure', status: 'pending' });
    expect(created.body.request.id).toBeDefined();
    const requestId = created.body.request.id;

    const duplicate = await createErasureRequest(userOneAccessToken);
    expect(duplicate.status).toBe(httpStatus.CONFLICT);

    await request(app).get(`/v1/privacy/requests/${requestId}`).set(otherUserAuth).expect(httpStatus.NOT_FOUND);
    const otherList = await request(app).get('/v1/privacy/requests').set(otherUserAuth).expect(httpStatus.OK);
    expect(otherList.body.requests.results).toHaveLength(0);

    await request(app).get('/v1/admin/privacy/requests').set(userAuth).expect(httpStatus.FORBIDDEN);
    await request(app)
      .post(`/v1/admin/privacy/requests/${requestId}/decision`)
      .set(userAuth)
      .send({ decision: 'approve' })
      .expect(httpStatus.FORBIDDEN);

    const adminList = await request(app)
      .get('/v1/admin/privacy/requests?type=erasure&status=pending')
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(adminList.body.requests.results.map((entry) => entry.id)).toContain(requestId);
    expect(adminList.body.requests.results[0].user.email).toBe(userOne.email);

    const adminGet = await request(app).get(`/v1/admin/privacy/requests/${requestId}`).set(adminAuth).expect(httpStatus.OK);
    expect(adminGet.body.request.id).toBe(requestId);

    const cancelled = await request(app)
      .post(`/v1/privacy/requests/${requestId}/cancel`)
      .set(userAuth)
      .expect(httpStatus.OK);
    expect(cancelled.body.request.status).toBe('cancelled');
    await request(app).post(`/v1/privacy/requests/${requestId}/cancel`).set(userAuth).expect(httpStatus.CONFLICT);
    const decisionAfterCancel = await request(app)
      .post(`/v1/admin/privacy/requests/${requestId}/decision`)
      .set(adminAuth)
      .send({ decision: 'approve' })
      .expect(httpStatus.CONFLICT);
    expect(decisionAfterCancel.body.errorCode).toBe('PRIVACY_REQUEST_NOT_PENDING');
  });

  test('rejects erasure without removing data, then approves and anonymizes the account while retaining financial records', async () => {
    await insertUsers([userOne, userTwo, admin]);
    const owned = await createOwnedData(userOne, 'ONE');
    await request(app)
      .put('/v1/privacy/consents/marketing_email')
      .set(userAuth)
      .send({ granted: true })
      .expect(httpStatus.OK);

    const first = await createErasureRequest(userOneAccessToken).expect(httpStatus.ACCEPTED);
    const rejected = await request(app)
      .post(`/v1/admin/privacy/requests/${first.body.request.id}/decision`)
      .set(adminAuth)
      .send({ decision: 'reject', note: 'Please contact support to verify ownership' })
      .expect(httpStatus.OK);
    expect(rejected.body.request).toMatchObject({
      status: 'rejected',
      decision: 'rejected',
      decisionNote: 'Please contact support to verify ownership',
    });
    expect((await User.findById(userOne._id)) !== null).toBe(true);
    expect(await Notification.countDocuments({ user: userOne._id })).toBe(1);

    const second = await createErasureRequest(userOneAccessToken).expect(httpStatus.ACCEPTED);
    const approved = await request(app)
      .post(`/v1/admin/privacy/requests/${second.body.request.id}/decision`)
      .set(adminAuth)
      .send({ decision: 'approve', note: 'Identity verified' })
      .expect(httpStatus.OK);
    expect(approved.body.request).toMatchObject({
      status: 'completed',
      decision: 'approved',
      decisionNote: 'Identity verified',
    });
    expect(approved.body.request.outcome).toMatchObject({ anonymized: true });

    const tombstone = await User.findById(userOne._id).select('+active').setOptions({ includeDeleted: true });
    expect(tombstone).not.toBeNull();
    expect(tombstone.purgedAt).toBeInstanceOf(Date);
    expect(tombstone.active).toBe(false);
    expect(tombstone.email).not.toBe(userOne.email);
    expect(tombstone.username).not.toBe(userOne.username);
    expect(await Profile.countDocuments({ user: userOne._id }).setOptions({ includeDeleted: true })).toBe(0);
    expect(await Booking.countDocuments({ user: userOne._id })).toBe(1);
    expect(await Payment.countDocuments({ user: userOne._id })).toBe(1);
    expect(await Invoice.countDocuments({ user: userOne._id })).toBe(1);

    const review = await Review.findById(owned.review._id);
    expect(review).not.toBeNull();
    expect(review.authorSnapshot.username).toBe('Deleted user');
    expect(await Notification.countDocuments({ user: userOne._id })).toBe(0);
    expect(await Favourite.countDocuments({ user: userOne._id })).toBe(0);
    expect(await Wishlist.countDocuments({ user: userOne._id })).toBe(0);
    expect(await Itinerary.countDocuments({ user: userOne._id })).toBe(0);
    expect(await RecentlyViewed.countDocuments({ user: userOne._id })).toBe(0);
    expect(await GuideProfile.countDocuments({ user: userOne._id })).toBe(0);
    expect(await SupportTicket.countDocuments({ user: userOne._id })).toBe(0);
    expect(await SupportMessage.countDocuments({ ticket: owned.ticket._id })).toBe(0);
    expect(await Token.countDocuments({ user: userOne._id })).toBe(0);

    const consents = await ConsentRecord.find({ user: userOne._id }).lean();
    expect(consents.length).toBeGreaterThan(0);
    expect(consents.every((record) => record.status === 'withdrawn')).toBe(true);

    const storedRequest = await PrivacyRequest.findById(second.body.request.id).lean();
    expect(storedRequest.decision).toBe('approved');
    expect(String(storedRequest.processedBy)).toBe(String(admin._id));
    expect(storedRequest.completedAt).toBeInstanceOf(Date);
    const auditActions = (
      await AuditEvent.find({ resourceType: 'privacy_request', resourceId: storedRequest._id }).lean()
    ).map((event) => event.action);
    expect(auditActions).toEqual(
      expect.arrayContaining(['privacy.erasure_requested', 'privacy.request_approved', 'privacy.erasure_completed'])
    );
    expect(await User.countDocuments({ _id: userTwo._id })).toBe(1);
  });

  test('erasure deletes a user with no reviews and keeps only the request and retention records', async () => {
    await insertUsers([userOne, admin]);
    await createProfile(userOne);
    const tourId = new mongoose.Types.ObjectId();
    await Booking.create({
      user: userOne._id,
      tour: tourId,
      departureDate: new Date('2027-03-01T08:00:00.000Z'),
      partySize: 1,
      unitPriceMinor: 1000,
      totalPriceMinor: 1000,
      currency: 'USD',
      status: 'completed',
      paymentStatus: 'paid',
      cancellationPolicy: { freeCancellationHours: 24, refundPercentage: 100 },
    });
    const created = await createErasureRequest(userOneAccessToken).expect(httpStatus.ACCEPTED);
    const approved = await request(app)
      .post(`/v1/admin/privacy/requests/${created.body.request.id}/decision`)
      .set(adminAuth)
      .send({ decision: 'approve' })
      .expect(httpStatus.OK);
    expect(approved.body.request).toMatchObject({ status: 'completed', decision: 'approved' });
    expect(approved.body.request.outcome).toMatchObject({ anonymized: false });
    expect(await User.findById(userOne._id).setOptions({ includeDeleted: true })).toBeNull();
    expect(await Profile.countDocuments({ user: userOne._id }).setOptions({ includeDeleted: true })).toBe(0);
    expect(await Booking.countDocuments({ user: userOne._id })).toBe(1);
    expect(await PrivacyRequest.countDocuments({ user: userOne._id })).toBe(1);
  });
});
