const httpStatus = require('http-status');
const { LegalDocument } = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');
const platformSettingsService = require('./platformSettings.service');
const { withTransaction } = require('../utils/transaction');
const {
  LEGAL_DOCUMENT_KINDS,
  LEGAL_DOCUMENT_STATUSES,
  LEGAL_DOCUMENT_VERSION_PATTERN,
  LEGAL_DOCUMENT_VERSION_MAX_LENGTH,
  LEGAL_DOCUMENT_BODY_MAX_LENGTH,
  legalDocumentLabel,
  isLegalDocumentKind,
} = require('../config/legal');
const { sha256Hex, resolveLegalPlaceholders, validateLegalDocumentData } = require('../utils/legalContent');
const { renderLegalMarkdown } = require('../utils/legalMarkdown');

const actorIdOf = (actor) => {
  if (!actor) return null;
  return actor._id || actor.id || null;
};

const invalidDocument = (message, errorCode) => new ApiError(httpStatus.BAD_REQUEST, message, true, '', errorCode);

const assertKind = (kind) => {
  if (!isLegalDocumentKind(kind)) {
    throw invalidDocument('Unknown legal document kind', 'LEGAL_DOCUMENT_KIND_INVALID');
  }
};

const assertVersion = (version) => {
  if (
    typeof version !== 'string' ||
    version.length > LEGAL_DOCUMENT_VERSION_MAX_LENGTH ||
    !LEGAL_DOCUMENT_VERSION_PATTERN.test(version)
  ) {
    throw invalidDocument('Invalid legal document version', 'LEGAL_DOCUMENT_VERSION_INVALID');
  }
};

const assertBody = (bodyMarkdown) => {
  if (typeof bodyMarkdown !== 'string' || bodyMarkdown.trim() === '') {
    throw invalidDocument('bodyMarkdown must not be empty', 'LEGAL_DOCUMENT_BODY_INVALID');
  }
  if (bodyMarkdown.length > LEGAL_DOCUMENT_BODY_MAX_LENGTH) {
    throw invalidDocument(
      `bodyMarkdown must be at most ${LEGAL_DOCUMENT_BODY_MAX_LENGTH} characters`,
      'LEGAL_DOCUMENT_BODY_INVALID'
    );
  }
};

const normalizeEffectiveAt = (effectiveAt) => {
  const date = effectiveAt instanceof Date ? effectiveAt : new Date(effectiveAt);
  if (Number.isNaN(date.getTime())) {
    throw invalidDocument('effectiveAt must be a valid date', 'LEGAL_DOCUMENT_EFFECTIVE_AT_INVALID');
  }
  return date;
};

const normalizeData = (data) => {
  try {
    return validateLegalDocumentData(data);
  } catch (error) {
    throw invalidDocument(error.message, 'LEGAL_DOCUMENT_DATA_INVALID');
  }
};

const publicDocumentView = (doc) => {
  const view = {
    kind: doc.kind,
    title: legalDocumentLabel(doc.kind),
    version: doc.version,
    effectiveAt: doc.effectiveAt,
    publishedAt: doc.publishedAt,
    checksum: doc.checksum,
    content: renderLegalMarkdown(doc.bodyMarkdown),
  };
  if (doc.data !== null && doc.data !== undefined) view.data = doc.data;
  return view;
};

const getCurrentPublishedDocument = async (kind) => {
  assertKind(kind);
  const document = await LegalDocument.findOne({ kind: { $eq: kind }, status: { $eq: 'published' } });
  if (!document) {
    throw new ApiError(
      httpStatus.NOT_FOUND,
      `No published ${kind} document is currently available`,
      true,
      '',
      'LEGAL_DOCUMENT_NOT_PUBLISHED'
    );
  }
  return document;
};

/**
 * Internal exact-version lookup for snapshots and acceptance evidence. Retired
 * versions remain retrievable; drafts were never published and are excluded.
 */
const getDocumentByVersion = async (kind, version) => {
  assertKind(kind);
  assertVersion(version);
  const document = await LegalDocument.findOne({
    kind: { $eq: kind },
    version: { $eq: version },
    status: { $in: ['published', 'retired'] },
  });
  if (!document) {
    throw new ApiError(
      httpStatus.NOT_FOUND,
      `Legal document ${kind}@${version} was not found`,
      true,
      '',
      'LEGAL_DOCUMENT_VERSION_NOT_FOUND'
    );
  }
  return document;
};

const listPublicDocuments = async () => {
  const documents = await LegalDocument.find({ status: 'published' }).sort({ kind: 1, effectiveAt: -1 }).lean();
  return documents.map(publicDocumentView);
};

const getPublicDocument = async (kind) => {
  const document = await getCurrentPublishedDocument(kind);
  return publicDocumentView(document.toObject());
};

const listAdminDocuments = async ({ kind, version, status, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (kind) filter.kind = { $eq: kind };
  if (version) filter.version = { $eq: version };
  if (status) filter.status = { $eq: status };
  const [results, totalResults] = await Promise.all([
    LegalDocument.find(filter)
      .sort({ kind: 1, effectiveAt: -1, createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    LegalDocument.countDocuments(filter),
  ]);
  return {
    results,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getAdminDocument = async (documentId) => {
  const document = await LegalDocument.findById(documentId);
  if (!document) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Legal document not found', true, '', 'LEGAL_DOCUMENT_NOT_FOUND');
  }
  return document;
};

const createDraft = async ({ kind, version, effectiveAt, bodyMarkdown, data = null, actor = null, requestId = null }) => {
  assertKind(kind);
  assertVersion(version);
  const normalizedEffectiveAt = normalizeEffectiveAt(effectiveAt);
  assertBody(bodyMarkdown);
  const normalizedData = normalizeData(data);
  const actorId = actorIdOf(actor);

  let document;
  try {
    document = await LegalDocument.create({
      kind,
      version,
      effectiveAt: normalizedEffectiveAt,
      status: 'draft',
      bodyMarkdown,
      data: normalizedData,
      createdBy: actorId,
      updatedBy: actorId,
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Legal document ${kind}@${version} already exists`,
        true,
        '',
        'LEGAL_DOCUMENT_VERSION_EXISTS'
      );
    }
    throw error;
  }

  await auditService.recordAuditSafe({
    action: 'legal_document.created',
    resourceType: 'legal_document',
    resourceId: document._id,
    actor,
    requestId,
    metadata: { kind: document.kind, version: document.version },
  });
  return document;
};

const updateDraft = async ({ documentId, updates = {}, actor = null, requestId = null }) => {
  const document = await getAdminDocument(documentId);
  if (document.status !== 'draft') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only draft legal documents can be edited; publish a new version instead',
      true,
      '',
      'LEGAL_DOCUMENT_IMMUTABLE'
    );
  }

  const changedFields = [];
  if (updates.effectiveAt !== undefined) {
    document.effectiveAt = normalizeEffectiveAt(updates.effectiveAt);
    changedFields.push('effectiveAt');
  }
  if (updates.bodyMarkdown !== undefined) {
    assertBody(updates.bodyMarkdown);
    document.bodyMarkdown = updates.bodyMarkdown;
    changedFields.push('bodyMarkdown');
  }
  if (updates.data !== undefined) {
    document.data = normalizeData(updates.data);
    changedFields.push('data');
  }
  if (!changedFields.length) return document;

  const actorId = actorIdOf(actor);
  document.updatedBy = actorId;
  try {
    await document.save();
  } catch (error) {
    if (error.code === 'LEGAL_DOCUMENT_IMMUTABLE') {
      throw new ApiError(httpStatus.CONFLICT, error.message, true, '', 'LEGAL_DOCUMENT_IMMUTABLE');
    }
    throw error;
  }

  await auditService.recordAuditSafe({
    action: 'legal_document.updated',
    resourceType: 'legal_document',
    resourceId: document._id,
    actor,
    requestId,
    metadata: { kind: document.kind, version: document.version, fields: changedFields },
  });
  return document;
};

/**
 * Publish a draft as the single current version of its kind. Placeholders are
 * resolved from PlatformSettings, the SHA-256 checksum is stored, and any
 * previously published version is retired in the same transaction.
 */
const publishDocument = async ({ documentId, actor = null, requestId = null }) => {
  const actorId = actorIdOf(actor);
  if (!actorId) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'An authenticated actor is required to publish a legal document',
      true,
      '',
      'LEGAL_DOCUMENT_ACTOR_REQUIRED'
    );
  }

  const initial = await LegalDocument.findById(documentId);
  if (!initial) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Legal document not found', true, '', 'LEGAL_DOCUMENT_NOT_FOUND');
  }
  if (initial.status === 'published') return initial;
  if (initial.status === 'retired') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Retired legal documents cannot be republished; create a new version instead',
      true,
      '',
      'LEGAL_DOCUMENT_RETIRED'
    );
  }

  const settings = await platformSettingsService.requireCompleteSettings();
  const now = new Date();
  let retiredDocument = null;
  let publishedDocument = null;
  let didPublish = false;

  try {
    await withTransaction(async (session) => {
      retiredDocument = null;
      publishedDocument = null;
      didPublish = false;

      const document = await LegalDocument.findById(documentId).session(session);
      if (!document) {
        throw new ApiError(httpStatus.NOT_FOUND, 'Legal document not found', true, '', 'LEGAL_DOCUMENT_NOT_FOUND');
      }
      if (document.status === 'published') {
        publishedDocument = document;
        return;
      }
      if (document.status !== 'draft') {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Retired legal documents cannot be republished; create a new version instead',
          true,
          '',
          'LEGAL_DOCUMENT_RETIRED'
        );
      }

      const { body, unresolvedTokens } = resolveLegalPlaceholders(document.bodyMarkdown, {
        settings,
        document,
      });
      if (unresolvedTokens.length) {
        throw new ApiError(
          httpStatus.BAD_REQUEST,
          `Unresolved legal document placeholders: ${unresolvedTokens.join(', ')}`,
          true,
          '',
          'LEGAL_DOCUMENT_PLACEHOLDERS_UNRESOLVED'
        );
      }
      const checksum = sha256Hex(body);

      const previous = await LegalDocument.findOne({
        kind: document.kind,
        status: 'published',
        _id: { $ne: document._id },
      }).session(session);
      if (previous) {
        previous.status = 'retired';
        previous.retiredAt = now;
        previous.retiredBy = actorId;
        previous.updatedBy = actorId;
        await previous.save({ session });
        retiredDocument = previous;
      }

      document.bodyMarkdown = body;
      document.checksum = checksum;
      document.status = 'published';
      document.publishedAt = now;
      document.publishedBy = actorId;
      document.updatedBy = actorId;
      await document.save({ session });
      publishedDocument = document;
      didPublish = true;
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.code === 11000) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Another legal document version was published concurrently; reload and retry',
        true,
        '',
        'LEGAL_DOCUMENT_PUBLISH_CONFLICT'
      );
    }
    if (error.code === 'LEGAL_DOCUMENT_IMMUTABLE') {
      throw new ApiError(httpStatus.CONFLICT, error.message, true, '', 'LEGAL_DOCUMENT_IMMUTABLE');
    }
    throw error;
  }

  if (didPublish && publishedDocument) {
    if (retiredDocument) {
      await auditService.recordAuditSafe({
        action: 'legal_document.retired',
        resourceType: 'legal_document',
        resourceId: retiredDocument._id,
        actor,
        requestId,
        metadata: {
          kind: retiredDocument.kind,
          version: retiredDocument.version,
          supersededByVersion: publishedDocument.version,
        },
      });
    }
    await auditService.recordAuditSafe({
      action: 'legal_document.published',
      resourceType: 'legal_document',
      resourceId: publishedDocument._id,
      actor,
      requestId,
      metadata: {
        kind: publishedDocument.kind,
        version: publishedDocument.version,
        checksum: publishedDocument.checksum,
        supersededVersion: retiredDocument ? retiredDocument.version : null,
      },
    });
  }

  return publishedDocument;
};

const retireDocument = async ({ documentId, actor = null, requestId = null, reason = null }) => {
  const actorId = actorIdOf(actor);
  if (!actorId) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'An authenticated actor is required to retire a legal document',
      true,
      '',
      'LEGAL_DOCUMENT_ACTOR_REQUIRED'
    );
  }
  const document = await getAdminDocument(documentId);
  if (document.status === 'retired') return document;
  if (document.status !== 'published') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only published legal documents can be retired',
      true,
      '',
      'LEGAL_DOCUMENT_NOT_PUBLISHED'
    );
  }

  const now = new Date();
  const updated = await LegalDocument.findOneAndUpdate(
    { _id: document._id, status: 'published' },
    { $set: { status: 'retired', retiredAt: now, retiredBy: actorId, updatedBy: actorId } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    const fresh = await LegalDocument.findById(document._id);
    if (fresh && fresh.status === 'retired') return fresh;
    throw new ApiError(
      httpStatus.CONFLICT,
      'Legal document changed concurrently; reload and retry',
      true,
      '',
      'LEGAL_DOCUMENT_RETIRE_CONFLICT'
    );
  }

  await auditService.recordAuditSafe({
    action: 'legal_document.retired',
    resourceType: 'legal_document',
    resourceId: updated._id,
    actor,
    requestId,
    reason,
    metadata: { kind: updated.kind, version: updated.version },
  });
  return updated;
};

module.exports = {
  LEGAL_DOCUMENT_KINDS,
  LEGAL_DOCUMENT_STATUSES,
  listPublicDocuments,
  getPublicDocument,
  getCurrentPublishedDocument,
  getDocumentByVersion,
  listAdminDocuments,
  getAdminDocument,
  createDraft,
  updateDraft,
  publishDocument,
  retireDocument,
};
