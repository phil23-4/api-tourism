const crypto = require('crypto');
const mongoose = require('mongoose');
const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { LegalDocument, PlatformSettings, PolicyAcceptance, AuditEvent, Role } = require('../../src/models');
const legalDocumentService = require('../../src/services/legalDocument.service');
const policyAcceptanceService = require('../../src/services/policyAcceptance.service');
const { PERMISSIONS } = require('../../src/config/permissions');
const { insertUsers, userOne, userTwo, admin, adminTwo } = require('../fixtures/user.fixture');
const {
  userOneAccessToken,
  userTwoAccessToken,
  adminAccessToken,
  adminTwoAccessToken,
} = require('../fixtures/token.fixture');

setupTestDB();

const authAs = (token) => ({ Authorization: `Bearer ${token}` });

const settingsPayload = (overrides = {}) => ({
  legalName: 'Zim Tourism Platform (Private) Limited',
  tradingName: 'Explore Zimbabwe',
  website: 'https://example.com',
  supportWhatsApp: '+263771234567',
  supportEmail: 'support@example.com',
  dpoContact: { name: 'Data Protection Officer', email: 'dpo@example.com', phone: '+263771234568' },
  businessHours: {
    schedule: [
      { dayOfWeek: 1, open: '08:00', close: '17:00' },
      { dayOfWeek: 2, open: '08:00', close: '17:00' },
      { dayOfWeek: 3, open: '08:00', close: '17:00' },
      { dayOfWeek: 4, open: '08:00', close: '17:00' },
      { dayOfWeek: 5, open: '08:00', close: '17:00' },
    ],
  },
  authorisedSignatory: { name: 'Tendai Founder', title: 'Director' },
  ...overrides,
});

const putSettings = (payload = settingsPayload(), token = adminAccessToken) =>
  request(app).put('/v1/admin/legal/settings').set(authAs(token)).send(payload);

const createDraft = (payload, token = adminAccessToken) =>
  request(app).post('/v1/admin/legal/documents').set(authAs(token)).send(payload);

const draftPayload = (overrides = {}) => ({
  kind: 'terms_of_service',
  version: '1.0.0',
  effectiveAt: '2027-01-01T00:00:00.000Z',
  bodyMarkdown:
    '# Terms\n\nEffective {{document.effectiveDate}}.\n\nProvided by {{platform.legalName}} at {{platform.supportEmail}} ' +
    '<script>alert(1)</script>.',
  ...overrides,
});

const publishDocument = (documentId, token = adminAccessToken) =>
  request(app).post(`/v1/admin/legal/documents/${documentId}/publish`).set(authAs(token));

const retireDocument = (documentId, token = adminAccessToken, body = {}) =>
  request(app).post(`/v1/admin/legal/documents/${documentId}/retire`).set(authAs(token)).send(body);

const accept = (payload, token = userOneAccessToken) =>
  request(app).post('/v1/legal/acceptances').set(authAs(token)).send(payload);

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

describe('Platform settings and legal admin authorization', () => {
  test('requires legal permissions, validates the singleton settings, and audits changes', async () => {
    await insertUsers([admin, userOne]);

    await request(app).get('/v1/admin/legal/documents').expect(httpStatus.UNAUTHORIZED);
    const forbiddenList = await request(app)
      .get('/v1/admin/legal/documents')
      .set(authAs(userOneAccessToken))
      .expect(httpStatus.FORBIDDEN);
    expect(forbiddenList.body.errorCode).toBe('PERMISSION_DENIED');
    await request(app).get('/v1/admin/legal/settings').set(authAs(userOneAccessToken)).expect(httpStatus.FORBIDDEN);
    await putSettings(settingsPayload(), userOneAccessToken).expect(httpStatus.FORBIDDEN);

    const emptySettings = await request(app)
      .get('/v1/admin/legal/settings')
      .set(authAs(adminAccessToken))
      .expect(httpStatus.OK);
    expect(emptySettings.body.settings).toBeNull();

    const badPhone = await putSettings(settingsPayload({ supportWhatsApp: '0771234567' })).expect(httpStatus.BAD_REQUEST);
    expect(badPhone.body.errorCode).toBe('VALIDATION_ERROR');

    const badHours = await putSettings(
      settingsPayload({
        businessHours: {
          schedule: [{ dayOfWeek: 1, open: '17:00', close: '08:00' }],
        },
      })
    ).expect(httpStatus.BAD_REQUEST);
    expect(badHours.body.errorCode).toBe('VALIDATION_ERROR');

    const duplicateDays = await putSettings(
      settingsPayload({
        businessHours: {
          schedule: [
            { dayOfWeek: 1, open: '08:00', close: '12:00' },
            { dayOfWeek: 1, open: '13:00', close: '17:00' },
          ],
        },
      })
    ).expect(httpStatus.BAD_REQUEST);
    expect(duplicateDays.body.errorCode).toBe('VALIDATION_ERROR');

    const created = await putSettings().expect(httpStatus.OK);
    expect(created.body.settings).toMatchObject({
      legalName: 'Zim Tourism Platform (Private) Limited',
      tradingName: 'Explore Zimbabwe',
      website: 'https://example.com',
      supportWhatsApp: '+263771234567',
      supportEmail: 'support@example.com',
      dpoContact: { email: 'dpo@example.com' },
      businessHours: { timezone: 'Africa/Harare' },
      authorisedSignatory: { name: 'Tendai Founder', title: 'Director' },
      updatedBy: admin._id.toHexString(),
    });
    expect(await PlatformSettings.countDocuments()).toBe(1);

    const repeated = await putSettings().expect(httpStatus.OK);
    expect(repeated.body.settings.id).toBe(created.body.settings.id);
    expect(await PlatformSettings.countDocuments()).toBe(1);

    const audit = await AuditEvent.find({ action: 'platform_settings.updated' });
    expect(audit).toHaveLength(1);
    expect(audit[0].resourceType).toBe('platform_settings');
    expect(audit[0].metadata.fields).toEqual(expect.arrayContaining(['legalName', 'supportWhatsApp']));
    expect(JSON.stringify(audit[0].metadata)).not.toContain('support@example.com');

    const fetched = await request(app).get('/v1/admin/legal/settings').set(authAs(adminAccessToken)).expect(httpStatus.OK);
    expect(fetched.body.settings.legalName).toBe('Zim Tourism Platform (Private) Limited');
  });

  test('recognises the legal permissions in the catalogue and admin role', async () => {
    expect(PERMISSIONS).toEqual(expect.arrayContaining(['legal.read', 'legal.publish']));
    await insertUsers([admin]);
    await Role.create({ key: 'admin', name: 'Administrator', permissions: [], isSystem: true });
    await request(app).get('/v1/admin/legal/documents').set(authAs(adminAccessToken)).expect(httpStatus.OK);
  });
});

describe('Legal document versions, checksums, and public exposure', () => {
  test('blocks unresolved placeholders and incomplete settings before publishing', async () => {
    await insertUsers([admin]);
    const noSettings = await createDraft(draftPayload({ version: '2.0.0' })).expect(httpStatus.CREATED);
    const failedSettings = await publishDocument(noSettings.body.document.id).expect(httpStatus.BAD_REQUEST);
    expect(failedSettings.body.errorCode).toBe('PLATFORM_SETTINGS_INCOMPLETE');

    await putSettings().expect(httpStatus.OK);
    const unresolved = await createDraft(
      draftPayload({ bodyMarkdown: '# Terms\n\n{{platform.unknown}} and {{platform.supportEmail}}' })
    ).expect(httpStatus.CREATED);
    const failedUnresolved = await publishDocument(unresolved.body.document.id).expect(httpStatus.BAD_REQUEST);
    expect(failedUnresolved.body.errorCode).toBe('LEGAL_DOCUMENT_PLACEHOLDERS_UNRESOLVED');

    const stored = await LegalDocument.findById(unresolved.body.document.id);
    expect(stored.status).toBe('draft');
    expect(stored.checksum).toBeNull();
  });

  test('publishes resolved content with a checksum, renders safely, and hides drafts', async () => {
    await insertUsers([admin]);
    await putSettings().expect(httpStatus.OK);

    const draft = await createDraft(draftPayload()).expect(httpStatus.CREATED);
    expect(draft.body.document.status).toBe('draft');
    expect(draft.body.document.bodyMarkdown).toContain('{{platform.supportEmail}}');

    const privacyDraft = await createDraft(
      draftPayload({ kind: 'privacy_policy', bodyMarkdown: '# Privacy\n\nDraft only' })
    ).expect(httpStatus.CREATED);

    const published = await publishDocument(draft.body.document.id).expect(httpStatus.OK);
    const { document } = published.body;
    expect(document.status).toBe('published');
    expect(document.publishedBy).toBe(admin._id.toHexString());
    expect(document.publishedAt).toBeTruthy();
    expect(document.bodyMarkdown).toContain('Zim Tourism Platform (Private) Limited');
    expect(document.bodyMarkdown).not.toContain('{{');
    expect(document.checksum).toBe(sha256(document.bodyMarkdown));

    const list = await request(app).get('/v1/legal').expect(httpStatus.OK);
    expect(list.body.documents).toHaveLength(1);
    expect(list.body.documents[0]).toMatchObject({
      kind: 'terms_of_service',
      title: 'Terms of Service',
      version: '1.0.0',
      checksum: document.checksum,
    });
    expect(list.body.documents[0].bodyMarkdown).toBeUndefined();
    expect(list.body.documents[0].publishedBy).toBeUndefined();
    expect(list.body.documents[0].content).toContain('<h1>Terms</h1>');
    expect(list.body.documents[0].content).toContain('support@example.com');
    expect(list.body.documents[0].content).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(list.body.documents[0].content).not.toContain('<script>');

    const fetched = await request(app).get('/v1/legal/terms_of_service').expect(httpStatus.OK);
    expect(fetched.body.document.checksum).toBe(document.checksum);
    expect(fetched.body.document.content).toBe(list.body.documents[0].content);

    const missing = await request(app).get('/v1/legal/privacy_policy').expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('LEGAL_DOCUMENT_NOT_PUBLISHED');
    await request(app).get('/v1/legal/not_a_kind').expect(httpStatus.BAD_REQUEST);

    const audit = await AuditEvent.findOne({ action: 'legal_document.published' });
    expect(audit).toBeTruthy();
    expect(audit.resourceType).toBe('legal_document');
    expect(audit.resourceId.toString()).toBe(document.id);
    expect(audit.metadata.checksum).toBe(document.checksum);
    expect(JSON.stringify(audit.metadata)).not.toContain('Terms');

    const editPublished = await request(app)
      .patch(`/v1/admin/legal/documents/${draft.body.document.id}`)
      .set(authAs(adminAccessToken))
      .send({ bodyMarkdown: '# Changed' })
      .expect(httpStatus.CONFLICT);
    expect(editPublished.body.errorCode).toBe('LEGAL_DOCUMENT_IMMUTABLE');

    const editDraft = await request(app)
      .patch(`/v1/admin/legal/documents/${privacyDraft.body.document.id}`)
      .set(authAs(adminAccessToken))
      .send({ bodyMarkdown: '# Privacy\n\nEdited draft' })
      .expect(httpStatus.OK);
    expect(editDraft.body.document.bodyMarkdown).toBe('# Privacy\n\nEdited draft');
    expect(editDraft.body.document.status).toBe('draft');

    const duplicate = await createDraft(draftPayload()).expect(httpStatus.CONFLICT);
    expect(duplicate.body.errorCode).toBe('LEGAL_DOCUMENT_VERSION_EXISTS');

    const adminList = await request(app)
      .get('/v1/admin/legal/documents')
      .query({ kind: 'terms_of_service', status: 'published' })
      .set(authAs(adminAccessToken))
      .expect(httpStatus.OK);
    expect(adminList.body.documents.totalResults).toBe(1);
    expect(adminList.body.documents.results[0].bodyMarkdown).toContain('Zim Tourism');
  });

  test('publishing a new version retires the previous one and retire removes public access', async () => {
    await insertUsers([admin, adminTwo]);
    await putSettings().expect(httpStatus.OK);

    const v1 = await createDraft(draftPayload({ version: '1.0.0', bodyMarkdown: '# Terms\n\nVersion one' })).expect(
      httpStatus.CREATED
    );
    await publishDocument(v1.body.document.id).expect(httpStatus.OK);

    const v2 = await createDraft(draftPayload({ version: '2.0.0', bodyMarkdown: '# Terms\n\nVersion two' })).expect(
      httpStatus.CREATED
    );
    const publishedV2 = await publishDocument(v2.body.document.id, adminTwoAccessToken).expect(httpStatus.OK);
    expect(publishedV2.body.document.status).toBe('published');
    expect(publishedV2.body.document.publishedBy).toBe(adminTwo._id.toHexString());

    const storedV1 = await LegalDocument.findOne({ kind: 'terms_of_service', version: '1.0.0' });
    expect(storedV1.status).toBe('retired');
    expect(storedV1.retiredAt).toBeTruthy();
    expect(storedV1.retiredBy.toHexString()).toBe(adminTwo._id.toHexString());
    expect(storedV1.checksum).toBeTruthy();

    const publicCurrent = await request(app).get('/v1/legal/terms_of_service').expect(httpStatus.OK);
    expect(publicCurrent.body.document.version).toBe('2.0.0');
    const publicList = await request(app).get('/v1/legal').expect(httpStatus.OK);
    expect(publicList.body.documents).toHaveLength(1);

    const oldVersion = await legalDocumentService.getDocumentByVersion('terms_of_service', '1.0.0');
    expect(oldVersion.status).toBe('retired');
    expect(oldVersion.checksum).toBe(storedV1.checksum);

    const draftV3 = await createDraft(draftPayload({ version: '3.0.0', bodyMarkdown: '# Terms\n\nDraft three' })).expect(
      httpStatus.CREATED
    );
    await expect(legalDocumentService.getDocumentByVersion('terms_of_service', '3.0.0')).rejects.toMatchObject({
      errorCode: 'LEGAL_DOCUMENT_VERSION_NOT_FOUND',
    });

    const auditRetired = await AuditEvent.find({ action: 'legal_document.retired' });
    expect(auditRetired).toHaveLength(1);
    expect(auditRetired[0].metadata.version).toBe('1.0.0');
    expect(auditRetired[0].metadata.supersededByVersion).toBe('2.0.0');

    const retired = await retireDocument(publishedV2.body.document.id, adminAccessToken, {
      reason: 'Superseded after review',
    }).expect(httpStatus.OK);
    expect(retired.body.document.status).toBe('retired');
    const afterRetire = await request(app).get('/v1/legal/terms_of_service').expect(httpStatus.NOT_FOUND);
    expect(afterRetire.body.errorCode).toBe('LEGAL_DOCUMENT_NOT_PUBLISHED');
    expect((await request(app).get('/v1/legal').expect(httpStatus.OK)).body.documents).toHaveLength(0);

    await retireDocument(publishedV2.body.document.id).expect(httpStatus.OK);
    const retiredAudit = await AuditEvent.find({ action: 'legal_document.retired' });
    expect(retiredAudit).toHaveLength(2);
    expect(retiredAudit.some((event) => event.reason === 'Superseded after review')).toBe(true);

    const republish = await publishDocument(publishedV2.body.document.id).expect(httpStatus.CONFLICT);
    expect(republish.body.errorCode).toBe('LEGAL_DOCUMENT_RETIRED');

    await publishDocument(draftV3.body.document.id).expect(httpStatus.OK);
    expect((await request(app).get('/v1/legal/terms_of_service').expect(httpStatus.OK)).body.document.version).toBe('3.0.0');

    const publishedV3 = await LegalDocument.findOne({ kind: 'terms_of_service', version: '3.0.0' });
    publishedV3.bodyMarkdown = '# Mutated';
    await expect(publishedV3.save()).rejects.toMatchObject({ code: 'LEGAL_DOCUMENT_IMMUTABLE' });
  });
});

describe('Policy acceptance evidence', () => {
  const acceptPayload = (overrides = {}) => ({
    kind: 'terms_of_service',
    version: '1.0.0',
    context: 'checkout',
    source: 'web',
    ...overrides,
  });

  test('records server-timestamped acceptance once and rejects stale or mismatched versions', async () => {
    await insertUsers([admin, userOne, userTwo]);
    await putSettings().expect(httpStatus.OK);

    await request(app).post('/v1/legal/acceptances').send(acceptPayload()).expect(httpStatus.UNAUTHORIZED);

    const unpublished = await accept(acceptPayload({ kind: 'privacy_policy' })).expect(httpStatus.NOT_FOUND);
    expect(unpublished.body.errorCode).toBe('LEGAL_DOCUMENT_NOT_PUBLISHED');

    const v1 = await createDraft(draftPayload({ version: '1.0.0', bodyMarkdown: '# Terms v1' })).expect(httpStatus.CREATED);
    await publishDocument(v1.body.document.id).expect(httpStatus.OK);
    const publishedV1 = await LegalDocument.findById(v1.body.document.id);

    const created = await accept(acceptPayload()).expect(httpStatus.CREATED);
    expect(created.body.acceptance).toMatchObject({
      kind: 'terms_of_service',
      version: '1.0.0',
      checksum: publishedV1.checksum,
      context: 'checkout',
      subjectType: 'user',
      userId: userOne._id.toHexString(),
      operatorId: null,
      source: 'web',
    });
    const firstId = created.body.acceptance.id;
    expect(new Date(created.body.acceptance.acceptedAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(created.body.acceptance.evidence).toBeUndefined();

    const repeated = await accept(acceptPayload()).expect(httpStatus.OK);
    expect(repeated.body.acceptance.id).toBe(firstId);
    expect(await PolicyAcceptance.countDocuments()).toBe(1);

    const invalidContext = await accept(acceptPayload({ context: 'operator_submission' })).expect(httpStatus.BAD_REQUEST);
    expect(invalidContext.body.errorCode).toBe('POLICY_ACCEPTANCE_SUBJECT_INVALID');

    const unexpectedOperator = await accept(
      acceptPayload({ operatorId: new mongoose.Types.ObjectId().toHexString() })
    ).expect(httpStatus.BAD_REQUEST);
    expect(unexpectedOperator.body.errorCode).toBe('POLICY_ACCEPTANCE_SUBJECT_INVALID');

    const v2 = await createDraft(draftPayload({ version: '2.0.0', bodyMarkdown: '# Terms v2' })).expect(httpStatus.CREATED);
    await publishDocument(v2.body.document.id).expect(httpStatus.OK);
    const publishedV2 = await LegalDocument.findById(v2.body.document.id);

    const stale = await accept(acceptPayload({ version: '1.0.0' })).expect(httpStatus.CONFLICT);
    expect(stale.body.errorCode).toBe('LEGAL_DOCUMENT_VERSION_STALE');
    expect(await PolicyAcceptance.countDocuments()).toBe(1);

    const mismatch = await accept(acceptPayload({ version: '2.0.0', checksum: '0'.repeat(64) })).expect(httpStatus.CONFLICT);
    expect(mismatch.body.errorCode).toBe('LEGAL_DOCUMENT_CHECKSUM_MISMATCH');

    const acceptedCurrent = await accept(acceptPayload({ version: '2.0.0', checksum: publishedV2.checksum })).expect(
      httpStatus.CREATED
    );
    expect(acceptedCurrent.body.acceptance.checksum).toBe(publishedV2.checksum);
    expect(await PolicyAcceptance.countDocuments()).toBe(2);

    const retired = await retireDocument(v2.body.document.id).expect(httpStatus.OK);
    expect(retired.body.document.status).toBe('retired');
    const afterRetire = await accept(
      acceptPayload({
        version: '2.0.0',
        context: 'operator_submission',
        operatorId: new mongoose.Types.ObjectId().toHexString(),
      })
    ).expect(httpStatus.NOT_FOUND);
    expect(afterRetire.body.errorCode).toBe('LEGAL_DOCUMENT_NOT_PUBLISHED');

    const notAcceptable = await accept(acceptPayload({ kind: 'partner_agreement_template' })).expect(httpStatus.BAD_REQUEST);
    expect(notAcceptable.body.errorCode).toBe('VALIDATION_ERROR');
  });

  test('scopes operator acceptances by operator and supports verified guest contacts internally', async () => {
    await insertUsers([admin, userOne, userTwo]);
    await putSettings().expect(httpStatus.OK);
    const draft = await createDraft(draftPayload({ version: '1.0.0' })).expect(httpStatus.CREATED);
    await publishDocument(draft.body.document.id).expect(httpStatus.OK);
    const current = await LegalDocument.findById(draft.body.document.id);
    const operatorId = new mongoose.Types.ObjectId().toHexString();

    const operatorAcceptance = await accept(
      acceptPayload({
        context: 'operator_submission',
        operatorId,
        source: 'mobile',
      })
    ).expect(httpStatus.CREATED);
    expect(operatorAcceptance.body.acceptance).toMatchObject({
      kind: 'terms_of_service',
      context: 'operator_submission',
      subjectType: 'operator',
      userId: userOne._id.toHexString(),
      operatorId,
      source: 'mobile',
    });

    const sameOperatorOtherUser = await accept(
      acceptPayload({ context: 'operator_submission', operatorId }),
      userTwoAccessToken
    ).expect(httpStatus.OK);
    expect(sameOperatorOtherUser.body.acceptance.id).toBe(operatorAcceptance.body.acceptance.id);
    expect(await PolicyAcceptance.countDocuments({ kind: 'terms_of_service', version: '1.0.0' })).toBe(1);

    const unverifiedGuest = await policyAcceptanceService
      .recordAcceptance({
        kind: 'terms_of_service',
        version: '1.0.0',
        context: 'checkout',
        actor: null,
        guestContact: { type: 'email', value: 'Guest@Example.com' },
        guestContactVerified: false,
      })
      .catch((error) => error);
    expect(unverifiedGuest.errorCode).toBe('POLICY_ACCEPTANCE_SUBJECT_INVALID');

    const guest = await policyAcceptanceService.recordAcceptance({
      kind: 'terms_of_service',
      version: '1.0.0',
      context: 'checkout',
      actor: null,
      guestContact: { type: 'email', value: 'Guest@Example.com' },
      guestContactVerified: true,
      requestId: 'req-guest',
    });
    expect(guest.created).toBe(true);
    expect(guest.acceptance.subjectType).toBe('guest_contact');
    expect(guest.acceptance.guestContact).toMatchObject({ type: 'email', value: 'guest@example.com' });
    expect(guest.acceptance.userId).toBeNull();
    expect(guest.acceptance.evidence.requestId).toBe('req-guest');

    const view = policyAcceptanceService.toAcceptanceView(guest.acceptance);
    expect(view.subjectType).toBe('guest_contact');
    expect(view.guestContact).toBeUndefined();
    expect(view.evidence).toBeUndefined();

    const repeatedGuest = await policyAcceptanceService.recordAcceptance({
      kind: 'terms_of_service',
      version: '1.0.0',
      context: 'checkout',
      actor: null,
      guestContact: { type: 'email', value: 'guest@example.com' },
      guestContactVerified: true,
    });
    expect(repeatedGuest.created).toBe(false);
    expect(repeatedGuest.acceptance.checksum).toBe(current.checksum);
    expect(await PolicyAcceptance.countDocuments({ subjectType: 'guest_contact' })).toBe(1);
  });
});
