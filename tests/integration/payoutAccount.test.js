const request = require('supertest');
const httpStatus = require('http-status');
const stripe = require('stripe');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, LedgerEntry, Payout, PayoutAccount } = require('../../src/models');
const { mockProvider } = require('../../src/services/payments');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

let eventSequence = 0;
const nextEventId = () => {
  eventSequence += 1;
  return `evt_connect_${Date.now()}_${eventSequence}`;
};

const sendStripeEvent = (event) => {
  const payload = JSON.stringify(event);
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: config.payments.stripe.webhookSecret,
  });
  return request(app)
    .post('/v1/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('stripe-signature', signature)
    .send(payload);
};

const startOnboarding = (token, body) =>
  request(app)
    .post('/v1/payout-accounts/onboarding')
    .set('Authorization', `Bearer ${token}`)
    .send(body || {});

describe('Payout account onboarding routes', () => {
  beforeEach(() => {
    mockProvider.reset();
  });

  test('starts self-service Stripe Connect onboarding and exposes account status', async () => {
    await insertUsers([userOne, userTwo, admin]);

    const created = await startOnboarding(userOneAccessToken).expect(httpStatus.CREATED);
    expect(created.body.account).toMatchObject({
      provider: 'stripe_connect',
      status: 'onboarding',
      onboardingComplete: false,
    });
    expect(created.body.account.providerAccountId).toMatch(/^mock_acct_/);
    expect(created.body.onboardingUrl).toMatch(/^https:\/\/mock\.stripe\.local\/connect\/onboarding\//);
    expect(created.body.expiresAt).toEqual(expect.any(String));
    const { id: accountId, providerAccountId } = created.body.account;

    const mine = await request(app)
      .get('/v1/payout-accounts/me')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(mine.body.account.id).toBe(accountId);

    await request(app)
      .get(`/v1/payout-accounts/${accountId}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .get(`/v1/payout-accounts/${accountId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    const listed = await request(app)
      .get('/v1/payout-accounts')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(listed.body.accounts.totalResults).toBe(1);
    await request(app)
      .get('/v1/payout-accounts')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);

    const link = await request(app)
      .post(`/v1/payout-accounts/${accountId}/onboarding-link`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(link.body.onboardingUrl).toContain(providerAccountId);

    const synced = await request(app)
      .post(`/v1/payout-accounts/${accountId}/sync`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(synced.body.account.status).toBe('onboarding');

    // Calling onboarding again reuses the existing account instead of creating a duplicate.
    const again = await startOnboarding(userOneAccessToken).expect(httpStatus.CREATED);
    expect(again.body.account.id).toBe(accountId);
    expect(await PayoutAccount.countDocuments({ user: userOne._id })).toBe(1);

    expect(await AuditEvent.countDocuments({ action: 'payout_account.created' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'payout_account.onboarding_started' })).toBe(3);

    // Admins can onboard another user; regular users cannot onboard someone else.
    await request(app)
      .post('/v1/payout-accounts/onboarding')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ user: userOne._id.toHexString() })
      .expect(httpStatus.FORBIDDEN);
    const forOther = await startOnboarding(adminAccessToken, { user: userTwo._id.toHexString() }).expect(httpStatus.CREATED);
    expect(forOther.body.account.user).toBe(userTwo._id.toHexString());
  });

  test('activates the account from an account.updated webhook and uses it for payouts', async () => {
    await insertUsers([userOne, admin]);
    const created = await startOnboarding(userOneAccessToken).expect(httpStatus.CREATED);
    const { id: accountId, providerAccountId } = created.body.account;

    await LedgerEntry.create({
      dedupeKey: 'test-charge:connect-payout',
      type: 'charge',
      direction: 'in',
      account: 'platform_cash',
      amountMinor: 10000,
      currency: 'USD',
      description: 'Test charge funding a Connect payout',
    });

    const notReady = await request(app)
      .post('/v1/payouts')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({
        recipient: userOne._id.toHexString(),
        amountMinor: 1000,
        currency: 'USD',
        provider: 'stripe_connect',
      })
      .expect(httpStatus.CONFLICT);
    expect(notReady.body.errorCode).toBe('PAYOUT_ACCOUNT_NOT_READY');

    const event = {
      id: nextEventId(),
      object: 'event',
      type: 'account.updated',
      data: {
        object: {
          id: providerAccountId,
          object: 'account',
          payouts_enabled: true,
          charges_enabled: true,
          details_submitted: true,
          requirements: { currently_due: [], past_due: [], disabled_reason: null },
        },
      },
    };
    await sendStripeEvent(event).expect(httpStatus.OK);

    const synced = await request(app)
      .get(`/v1/payout-accounts/${accountId}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(synced.body.account).toMatchObject({
      status: 'active',
      onboardingComplete: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
    });
    expect(await AuditEvent.countDocuments({ action: 'payout_account.updated' })).toBe(1);

    const payout = await request(app)
      .post('/v1/payouts')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({
        recipient: userOne._id.toHexString(),
        amountMinor: 1000,
        currency: 'USD',
        provider: 'stripe_connect',
      })
      .expect(httpStatus.CREATED);
    expect(payout.body.payout).toMatchObject({
      provider: 'stripe_connect',
      providerAccountId,
      status: 'paid',
    });
    expect(payout.body.payout.providerTransferId).toMatch(/^mock_tr_/);
    expect((await Payout.findById(payout.body.payout.id)).status).toBe('paid');
  });

  test('rejects unsupported payloads and missing accounts', async () => {
    await insertUsers([userOne]);
    const res = await request(app)
      .get('/v1/payout-accounts/me')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(res.body.errorCode).toBe('PAYOUT_ACCOUNT_NOT_FOUND');

    await request(app).post('/v1/payout-accounts/onboarding').send({}).expect(httpStatus.UNAUTHORIZED);
  });
});
