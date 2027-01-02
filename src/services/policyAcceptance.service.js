const httpStatus = require('http-status');
const crypto = require('crypto');
const { PolicyAcceptance } = require('../models');
const ApiError = require('../utils/ApiError');
const legalDocumentService = require('./legalDocument.service');
const {
  ACCEPTABLE_LEGAL_DOCUMENT_KINDS,
  POLICY_ACCEPTANCE_CONTEXTS,
  POLICY_ACCEPTANCE_SOURCES,
  GUEST_CONTACT_TYPES,
  isAcceptableLegalDocumentKind,
} = require('../config/legal');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const PHONE_PATTERN = /^\+?[0-9]{7,15}$/;

const invalidSubject = (message) =>
  new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'POLICY_ACCEPTANCE_SUBJECT_INVALID');

const normalizeObjectId = (value, field) => {
  const normalized = value && value._bsontype ? String(value) : String(value || '');
  if (!OBJECT_ID_PATTERN.test(normalized)) throw invalidSubject(`${field} must be a valid identifier`);
  return normalized.toLowerCase();
};

const normalizeGuestContact = (guestContact) => {
  if (!guestContact || !GUEST_CONTACT_TYPES.includes(guestContact.type) || typeof guestContact.value !== 'string') {
    throw invalidSubject('guestContact must include a supported type and value');
  }
  if (guestContact.type === 'email') {
    const value = guestContact.value.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(value)) throw invalidSubject('guestContact email is invalid');
    return { type: 'email', value };
  }
  const value = guestContact.value.trim().replace(/[\s()-]/g, '');
  if (!PHONE_PATTERN.test(value)) throw invalidSubject('guestContact phone is invalid');
  return { type: 'phone', value };
};

const buildSubject = ({ actor, operatorId, guestContact, guestContactVerified, context }) => {
  const actorId = actor && (actor._id || actor.id);
  if (actorId) {
    const normalizedActor = normalizeObjectId(actorId, 'userId');
    if (context === 'operator_submission') {
      if (!operatorId) throw invalidSubject('operatorId is required for operator submissions');
      const normalizedOperator = normalizeObjectId(operatorId, 'operatorId');
      return {
        subjectType: 'operator',
        subjectKey: `operator:${normalizedOperator}`,
        userId: normalizedActor,
        operatorId: normalizedOperator,
        guestContact: null,
      };
    }
    if (operatorId) throw invalidSubject('operatorId is only valid for operator submissions');
    return {
      subjectType: 'user',
      subjectKey: `user:${normalizedActor}`,
      userId: normalizedActor,
      operatorId: null,
      guestContact: null,
    };
  }

  if (guestContact) {
    if (context !== 'checkout') throw invalidSubject('Guest acceptances are only valid at checkout');
    if (!guestContactVerified) {
      throw invalidSubject('Guest contact must be verified before recording acceptance');
    }
    const normalized = normalizeGuestContact(guestContact);
    const digest = crypto.createHash('sha256').update(`${normalized.type}:${normalized.value}`).digest('hex');
    return {
      subjectType: 'guest_contact',
      subjectKey: `guest:${normalized.type}:${digest}`,
      userId: null,
      operatorId: null,
      guestContact: normalized,
    };
  }

  throw invalidSubject('A user, operator, or verified guest contact is required to accept a policy');
};

/**
 * Compare a client-supplied version (and optional checksum) with the currently
 * published document. Used by acceptance routes and by future checkout,
 * registration and operator-submission integrations.
 */
const assertCurrentVersion = async ({ kind, version, checksum = null }) => {
  if (!isAcceptableLegalDocumentKind(kind)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Legal document kind ${kind} cannot be accepted through a policy acceptance`,
      true,
      '',
      'LEGAL_DOCUMENT_NOT_ACCEPTABLE'
    );
  }
  const current = await legalDocumentService.getCurrentPublishedDocument(kind);
  if (!version || version !== current.version) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'The accepted legal document version is not current; reload and accept the current version',
      true,
      '',
      'LEGAL_DOCUMENT_VERSION_STALE'
    );
  }
  if (checksum && checksum !== current.checksum) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'The accepted legal document checksum does not match the current version',
      true,
      '',
      'LEGAL_DOCUMENT_CHECKSUM_MISMATCH'
    );
  }
  return current;
};

/**
 * Record server-timestamped acceptance evidence for a subject and the currently
 * published document version. Repeating the same subject/kind/version returns
 * the existing record (unique per subject + kind + version).
 */
const recordAcceptance = async ({
  kind,
  version,
  checksum = null,
  context,
  source = 'api',
  actor = null,
  operatorId = null,
  guestContact = null,
  guestContactVerified = false,
  requestId = null,
  evidence = {},
}) => {
  if (!ACCEPTABLE_LEGAL_DOCUMENT_KINDS.includes(kind)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Legal document kind ${kind} cannot be accepted through a policy acceptance`,
      true,
      '',
      'LEGAL_DOCUMENT_NOT_ACCEPTABLE'
    );
  }
  if (!POLICY_ACCEPTANCE_CONTEXTS.includes(context)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Unknown policy acceptance context',
      true,
      '',
      'POLICY_ACCEPTANCE_CONTEXT_INVALID'
    );
  }
  if (!POLICY_ACCEPTANCE_SOURCES.includes(source)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Unknown policy acceptance source',
      true,
      '',
      'POLICY_ACCEPTANCE_SOURCE_INVALID'
    );
  }

  const subject = buildSubject({ actor, operatorId, guestContact, guestContactVerified, context });
  const current = await assertCurrentVersion({ kind, version, checksum });
  const acceptedAt = new Date();

  const fields = {
    kind,
    version: current.version,
    checksum: current.checksum,
    context,
    ...subject,
    acceptedAt,
    source,
    evidence: {
      requestId: requestId || null,
      ipHash: evidence && evidence.ipHash ? String(evidence.ipHash) : null,
      userAgentHash: evidence && evidence.userAgentHash ? String(evidence.userAgentHash) : null,
    },
  };

  try {
    const acceptance = await PolicyAcceptance.create(fields);
    return { acceptance, created: true };
  } catch (error) {
    if (error.code === 11000) {
      const existing = await PolicyAcceptance.findOne({
        subjectKey: { $eq: subject.subjectKey },
        kind: { $eq: kind },
        version: { $eq: current.version },
      });
      if (existing) return { acceptance: existing, created: false };
      throw new ApiError(
        httpStatus.CONFLICT,
        'A policy acceptance for this subject and version is being recorded concurrently; retry',
        true,
        '',
        'POLICY_ACCEPTANCE_CONFLICT'
      );
    }
    throw error;
  }
};

const toAcceptanceView = (record) => ({
  id: record._id ? String(record._id) : record.id,
  kind: record.kind,
  version: record.version,
  checksum: record.checksum,
  context: record.context,
  subjectType: record.subjectType,
  userId: record.userId ? String(record.userId) : null,
  operatorId: record.operatorId ? String(record.operatorId) : null,
  acceptedAt: record.acceptedAt,
  source: record.source,
});

module.exports = {
  assertCurrentVersion,
  recordAcceptance,
  toAcceptanceView,
};
