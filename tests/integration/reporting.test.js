const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, LedgerEntry, SavedReportView } = require('../../src/models');
const { insertUsers, admin, adminTwo, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, adminTwoAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const RANGE = { from: '2026-01-01T00:00:00.000Z', to: '2026-03-01T00:00:00.000Z' };
const JANUARY = new Date('2026-01-15T12:00:00.000Z');
const FEBRUARY = new Date('2026-02-15T12:00:00.000Z');

const createdAt = (id, date) => LedgerEntry.collection.updateOne({ _id: id }, { $set: { createdAt: date } });

const createLedgerEntry = async (overrides) => {
  const entry = await LedgerEntry.create({
    dedupeKey: overrides.dedupeKey,
    type: overrides.type,
    direction: overrides.direction,
    account: overrides.account || 'platform_cash',
    amountMinor: overrides.amountMinor,
    currency: overrides.currency || 'USD',
    booking: overrides.booking || null,
    payment: overrides.payment || null,
    refund: overrides.refund || null,
    payout: overrides.payout || null,
  });
  await createdAt(entry._id, overrides.createdAt || JANUARY);
  return entry;
};

const createReportView = (body, token = adminAccessToken, idempotencyKey = null) => {
  const req = request(app).post('/v1/admin/report-views').set('Authorization', `Bearer ${token}`).send(body);
  if (idempotencyKey) req.set('Idempotency-Key', idempotencyKey);
  return req;
};

describe('Ledger movement reporting', () => {
  beforeEach(async () => {
    await insertUsers([admin]);
  });

  test('separates operating cash, promotions, and gift-card liability movements', async () => {
    const entries = [
      { dedupeKey: 'report:charge:usd', type: 'charge', direction: 'in', amountMinor: 10000 },
      { dedupeKey: 'report:refund:usd', type: 'refund', direction: 'out', amountMinor: 2000 },
      { dedupeKey: 'report:payout:usd', type: 'payout', direction: 'out', amountMinor: 3000 },
      { dedupeKey: 'report:adjustment-in:usd', type: 'adjustment', direction: 'in', amountMinor: 500 },
      { dedupeKey: 'report:adjustment-out:usd', type: 'adjustment', direction: 'out', amountMinor: 100 },
      {
        dedupeKey: 'report:promo:usd',
        type: 'promo_discount',
        direction: 'out',
        account: 'promo_discount',
        amountMinor: 1200,
      },
      {
        dedupeKey: 'report:gift-issue:usd',
        type: 'gift_card_issue',
        direction: 'in',
        account: 'gift_card_liability',
        amountMinor: 5000,
      },
      {
        dedupeKey: 'report:gift-purchase:usd',
        type: 'gift_card_purchase',
        direction: 'in',
        amountMinor: 1500,
      },
      {
        dedupeKey: 'report:gift-reversal-cash:usd',
        type: 'gift_card_reversal',
        direction: 'out',
        account: 'platform_cash',
        amountMinor: 700,
      },
      {
        dedupeKey: 'report:gift-reversal-liability:usd',
        type: 'gift_card_reversal',
        direction: 'out',
        account: 'gift_card_liability',
        amountMinor: 500,
      },
      {
        dedupeKey: 'report:gift-redeem:usd',
        type: 'gift_card_redeem',
        direction: 'in',
        account: 'platform_cash',
        amountMinor: 800,
      },
      {
        dedupeKey: 'report:gift-void:usd',
        type: 'gift_card_void',
        direction: 'out',
        account: 'gift_card_liability',
        amountMinor: 300,
      },
      { dedupeKey: 'report:charge:feb:usd', type: 'charge', direction: 'in', amountMinor: 4000, createdAt: FEBRUARY },
      {
        dedupeKey: 'report:gift-issue:feb:usd',
        type: 'gift_card_issue',
        direction: 'in',
        account: 'gift_card_liability',
        amountMinor: 1000,
        createdAt: FEBRUARY,
      },
      { dedupeKey: 'report:charge:zig', type: 'charge', direction: 'in', amountMinor: 5000, currency: 'ZiG' },
      {
        dedupeKey: 'report:outside',
        type: 'charge',
        direction: 'in',
        amountMinor: 9999,
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
      },
    ];
    await Promise.all(entries.map((entry) => createLedgerEntry(entry)));

    const res = await request(app)
      .get('/v1/admin/analytics/ledger-summary')
      .query({ ...RANGE, granularity: 'month' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.report).toMatchObject({
      key: 'ledger.summary',
      version: 1,
      parameters: { timezone: 'Africa/Harare', granularity: 'month' },
    });
    const usd = res.body.report.data.currencies.find((entry) => entry.currency === 'USD');
    expect(usd.totals).toEqual({
      cash: {
        chargesMinor: 14000,
        refundsMinor: 2000,
        payoutsMinor: 3000,
        adjustmentsInMinor: 500,
        adjustmentsOutMinor: 100,
        providerFeesMinor: 0,
        netOperatingCashMinor: 9400,
      },
      promotions: { discountMinor: 1200, count: 1 },
      giftCards: {
        purchasesMinor: 1500,
        issuedMinor: 6000,
        redeemedMinor: 800,
        voidedMinor: 300,
        reversedMinor: 500,
        restoredMinor: 0,
        cashReversalsMinor: 700,
        netLiabilityMovementMinor: 4400,
      },
    });
    expect(usd.points).toHaveLength(2);
    expect(usd.points[0]).toMatchObject({
      cash: { chargesMinor: 10000, netOperatingCashMinor: 5400 },
      promotions: { discountMinor: 1200, count: 1 },
      giftCards: {
        purchasesMinor: 1500,
        issuedMinor: 5000,
        redeemedMinor: 800,
        voidedMinor: 300,
        reversedMinor: 500,
        restoredMinor: 0,
        cashReversalsMinor: 700,
        netLiabilityMovementMinor: 3400,
      },
    });
    expect(usd.points[1]).toMatchObject({
      cash: { chargesMinor: 4000, netOperatingCashMinor: 4000 },
      giftCards: { issuedMinor: 1000, netLiabilityMovementMinor: 1000 },
    });
    const zig = res.body.report.data.currencies.find((entry) => entry.currency === 'ZiG');
    expect(zig.totals.cash.netOperatingCashMinor).toBe(5000);
    expect(zig.totals.promotions.discountMinor).toBe(0);
    expect(zig.totals.giftCards.issuedMinor).toBe(0);
    expect(zig.totals.giftCards.purchasesMinor).toBe(0);

    const filtered = await request(app)
      .get('/v1/admin/analytics/ledger-summary')
      .query({ ...RANGE, currency: 'USD', granularity: 'month' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(filtered.body.report.data.currencies.map((entry) => entry.currency)).toEqual(['USD']);
  });

  test('requires analytics read permission', async () => {
    await insertUsers([userOne]);
    const res = await request(app)
      .get('/v1/admin/analytics/ledger-summary')
      .query(RANGE)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    expect(res.body.errorCode).toBe('PERMISSION_DENIED');
  });

  test('uses the requested IANA timezone for period boundaries', async () => {
    await createLedgerEntry({
      dedupeKey: 'report:timezone-boundary',
      type: 'charge',
      direction: 'in',
      amountMinor: 1000,
      createdAt: new Date('2026-01-31T23:30:00.000Z'),
    });

    const utc = await request(app)
      .get('/v1/admin/analytics/ledger-summary')
      .query({ ...RANGE, granularity: 'month', timezone: 'UTC' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const harare = await request(app)
      .get('/v1/admin/analytics/ledger-summary')
      .query({ ...RANGE, granularity: 'month', timezone: 'Africa/Harare' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(new Date(utc.body.report.data.currencies[0].points[0].period).toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(new Date(harare.body.report.data.currencies[0].points[0].period).toISOString()).toBe('2026-01-31T22:00:00.000Z');
  });
});

describe('Report definitions and resolved defaults', () => {
  beforeEach(async () => {
    await insertUsers([admin]);
  });

  test('lists report definitions without exposing executors', async () => {
    const res = await request(app)
      .get('/v1/admin/reports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    const keys = res.body.reports.map((report) => report.key);
    expect(keys).toEqual([
      'analytics.revenue',
      'analytics.top-tours',
      'analytics.top-destinations',
      'analytics.conversion',
      'analytics.cancellations',
      'analytics.guide-earnings',
      'ledger.summary',
    ]);
    expect(res.body.reports.find((report) => report.key === 'ledger.summary')).toMatchObject({
      permission: 'analytics.read',
      version: 1,
      timezone: 'Africa/Harare',
      defaults: { relativeRange: '30d', timezone: 'Africa/Harare', granularity: 'day' },
    });
    expect(res.body.reports[0]).not.toHaveProperty('execute');
  });

  test('resolves relative and default ranges at run time and rejects invalid ranges', async () => {
    const before = Date.now();
    const res = await request(app)
      .get('/v1/admin/reports/ledger.summary/run')
      .query({ relativeRange: '7d', granularity: 'week' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const after = Date.now();

    expect(res.body.report.parameters).toMatchObject({
      relativeRange: '7d',
      granularity: 'week',
      timezone: 'Africa/Harare',
    });
    const from = new Date(res.body.report.parameters.from).getTime();
    const to = new Date(res.body.report.parameters.to).getTime();
    expect(to).toBeGreaterThanOrEqual(before);
    expect(to).toBeLessThanOrEqual(after);
    expect(to - from).toBe(7 * 24 * 60 * 60 * 1000);

    const defaults = await request(app)
      .get('/v1/admin/reports/ledger.summary/run')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(defaults.body.report.parameters).toMatchObject({
      relativeRange: '30d',
      granularity: 'day',
      timezone: 'Africa/Harare',
    });
    expect(new Date(defaults.body.report.parameters.to) - new Date(defaults.body.report.parameters.from)).toBe(
      30 * 24 * 60 * 60 * 1000
    );

    const invalid = await request(app)
      .get('/v1/admin/reports/ledger.summary/run')
      .query({ relativeRange: '12d' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(invalid.body.errorCode).toBe('INVALID_REPORT_PARAMETERS');

    const conflicting = await request(app)
      .get('/v1/admin/reports/ledger.summary/run')
      .query({ relativeRange: '7d', from: RANGE.from })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(conflicting.body.errorCode).toBe('INVALID_REPORT_PARAMETERS');

    const badTimezone = await request(app)
      .get('/v1/admin/reports/ledger.summary/run')
      .query({ timezone: 'Mars/Olympus_Mons' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(badTimezone.body.errorCode).toBe('INVALID_REPORT_PARAMETERS');

    const wideRange = await request(app)
      .get('/v1/admin/reports/ledger.summary/run')
      .query({ from: '2010-01-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(wideRange.body.errorCode).toBe('INVALID_REPORT_PARAMETERS');

    const missing = await request(app)
      .get('/v1/admin/reports/not.a.report/run')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('REPORT_NOT_FOUND');
  });
});

describe('Saved report views', () => {
  beforeEach(async () => {
    await insertUsers([admin, adminTwo, userOne]);
  });

  test('creates, runs, updates, defaults, and deletes an owned view', async () => {
    const created = await createReportView(
      {
        reportKey: 'ledger.summary',
        name: 'Monthly ledger',
        parameters: { relativeRange: '90d', currency: 'USD', granularity: 'month' },
        isDefault: true,
      },
      adminAccessToken
    ).expect(httpStatus.CREATED);
    const { view } = created.body;
    expect(view).toMatchObject({
      reportKey: 'ledger.summary',
      name: 'Monthly ledger',
      parameters: { relativeRange: '90d', currency: 'USD', granularity: 'month' },
      definitionVersion: 1,
      isDefault: true,
      stale: false,
    });

    const otherUser = await request(app)
      .get(`/v1/admin/report-views/${view.id}`)
      .set('Authorization', `Bearer ${adminTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(otherUser.body.errorCode).toBe('REPORT_VIEW_NOT_FOUND');

    const sameNameOtherOwner = await createReportView(
      { reportKey: 'ledger.summary', name: 'monthly ledger', parameters: {} },
      adminTwoAccessToken
    ).expect(httpStatus.CREATED);
    expect(sameNameOtherOwner.body.view.name).toBe('monthly ledger');

    const listed = await request(app)
      .get('/v1/admin/report-views')
      .query({ reportKey: 'ledger.summary' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(listed.body.views.map((entry) => entry.id)).toEqual([view.id]);

    const ran = await request(app)
      .get(`/v1/admin/report-views/${view.id}/run`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(ran.body.report).toMatchObject({
      key: 'ledger.summary',
      version: 1,
      parameters: { relativeRange: '90d', currency: 'USD', granularity: 'month', timezone: 'Africa/Harare' },
    });
    expect(ran.body.view.id).toBe(view.id);
    expect(new Date(ran.body.report.parameters.to) - new Date(ran.body.report.parameters.from)).toBe(
      90 * 24 * 60 * 60 * 1000
    );

    const second = await createReportView(
      { reportKey: 'ledger.summary', name: 'Second ledger', parameters: {}, isDefault: true },
      adminAccessToken
    ).expect(httpStatus.CREATED);
    expect(second.body.view.isDefault).toBe(true);
    expect(await SavedReportView.countDocuments({ owner: admin._id, reportKey: 'ledger.summary', isDefault: true })).toBe(1);
    expect((await SavedReportView.findById(view.id)).isDefault).toBe(false);

    const conflict = await createReportView(
      { reportKey: 'ledger.summary', name: 'second ledger', parameters: {} },
      adminAccessToken
    ).expect(httpStatus.CONFLICT);
    expect(conflict.body.errorCode).toBe('REPORT_VIEW_NAME_TAKEN');

    const updated = await request(app)
      .patch(`/v1/admin/report-views/${view.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ name: 'Weekly ledger', parameters: { relativeRange: '7d' }, isDefault: true })
      .expect(httpStatus.OK);
    expect(updated.body.view).toMatchObject({
      name: 'Weekly ledger',
      parameters: { relativeRange: '7d' },
      isDefault: true,
      stale: false,
    });
    expect((await SavedReportView.findById(second.body.view.id)).isDefault).toBe(false);

    await request(app)
      .delete(`/v1/admin/report-views/${second.body.view.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);
    await request(app)
      .get(`/v1/admin/report-views/${second.body.view.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NOT_FOUND);

    expect(await AuditEvent.countDocuments({ action: 'report_view.created' })).toBe(3);
    expect(await AuditEvent.countDocuments({ action: 'report_view.updated' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'report_view.deleted' })).toBe(1);
  });

  test('stores absolute ranges and omitted defaults, and refreshes stale definition versions on re-save', async () => {
    const absolute = await createReportView({
      reportKey: 'analytics.revenue',
      name: 'January revenue',
      parameters: { from: '2026-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z', granularity: 'month' },
    }).expect(httpStatus.CREATED);

    expect(absolute.body.view.parameters).toEqual({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-02-01T00:00:00.000Z',
      granularity: 'month',
    });
    const absoluteRun = await request(app)
      .get(`/v1/admin/report-views/${absolute.body.view.id}/run`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(absoluteRun.body.report.parameters).toMatchObject({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-02-01T00:00:00.000Z',
      timezone: 'Africa/Harare',
      granularity: 'month',
    });

    const omitted = await createReportView({
      reportKey: 'ledger.summary',
      name: 'Default ledger',
      parameters: {},
    }).expect(httpStatus.CREATED);
    expect(omitted.body.view.parameters).toEqual({});
    const omittedRun = await request(app)
      .get(`/v1/admin/report-views/${omitted.body.view.id}/run`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(omittedRun.body.report.parameters).toMatchObject({
      relativeRange: '30d',
      timezone: 'Africa/Harare',
      granularity: 'day',
    });

    await SavedReportView.updateOne({ _id: omitted.body.view.id }, { $set: { definitionVersion: 99, name: 'Stale name' } });
    const stale = await request(app)
      .get(`/v1/admin/report-views/${omitted.body.view.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(stale.body.view.stale).toBe(true);

    const refused = await request(app)
      .get(`/v1/admin/report-views/${omitted.body.view.id}/run`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.CONFLICT);
    expect(refused.body.errorCode).toBe('REPORT_VIEW_STALE');

    const refreshed = await request(app)
      .patch(`/v1/admin/report-views/${omitted.body.view.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ parameters: {} })
      .expect(httpStatus.OK);
    expect(refreshed.body.view.definitionVersion).toBe(1);
    expect(refreshed.body.view.stale).toBe(false);
    await request(app)
      .get(`/v1/admin/report-views/${omitted.body.view.id}/run`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
  });

  test('rejects invalid saved parameters, empty updates, and callers without analytics access', async () => {
    const invalid = await createReportView({
      reportKey: 'ledger.summary',
      name: 'Invalid',
      parameters: { relativeRange: '12d' },
    }).expect(httpStatus.BAD_REQUEST);
    expect(invalid.body.errorCode).toBe('INVALID_REPORT_PARAMETERS');

    const created = await createReportView({ reportKey: 'ledger.summary', name: 'Valid', parameters: {} }).expect(
      httpStatus.CREATED
    );
    await request(app)
      .patch(`/v1/admin/report-views/${created.body.view.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({})
      .expect(httpStatus.BAD_REQUEST);

    const forbidden = await createReportView(
      { reportKey: 'ledger.summary', name: 'Forbidden', parameters: {} },
      userOneAccessToken
    ).expect(httpStatus.FORBIDDEN);
    expect(forbidden.body.errorCode).toBe('PERMISSION_DENIED');
  });

  test('caps the number of saved views per owner', async () => {
    await SavedReportView.insertMany(
      Array.from({ length: 50 }, (_, index) => ({
        owner: admin._id,
        reportKey: 'ledger.summary',
        name: `Ledger ${index}`,
        nameKey: `ledger ${index}`,
        parameters: {},
        definitionVersion: 1,
        isDefault: false,
      }))
    );

    const res = await createReportView({
      reportKey: 'ledger.summary',
      name: 'One too many',
      parameters: {},
    }).expect(httpStatus.CONFLICT);
    expect(res.body.errorCode).toBe('REPORT_VIEW_LIMIT');
  });
});
