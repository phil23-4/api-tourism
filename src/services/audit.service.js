const logger = require('../config/logger');
const { AuditEvent } = require('../models');
const securityPolicyService = require('./securityPolicy.service');

const actorDetails = (actor) => {
  if (!actor) return { actorId: null, actorRole: null };
  return {
    actorId: actor.id || actor._id || null,
    actorRole: actor.role || null,
  };
};

/**
 * Append an audit event. Callers that must not fail their primary action when
 * auditing is unavailable should use `recordAuditSafe`.
 * @param {Object} event
 * @returns {Promise<AuditEvent>}
 */
const recordAudit = async (
  {
    action,
    resourceType,
    resourceId,
    actor = null,
    requestId = null,
    batchId = null,
    parentResourceId = null,
    reason = null,
    metadata = {},
  },
  { session = null } = {}
) => {
  const policy = await securityPolicyService.getPolicy();
  const event = {
    action,
    resourceType,
    resourceId,
    ...actorDetails(actor),
    requestId,
    batchId,
    parentResourceId,
    reason,
    metadata,
    expireAt: new Date(Date.now() + policy.audit.retentionDays * 24 * 60 * 60 * 1000),
  };
  if (session) {
    const [created] = await AuditEvent.create([event], { session });
    return created;
  }
  return AuditEvent.create(event);
};

/**
 * Best-effort audit write: a logging/audit outage must not break login,
 * moderation, or another primary action. Failures are logged with context.
 * @param {Object} event
 * @returns {Promise<AuditEvent|null>}
 */
const recordAuditSafe = async (event) => {
  try {
    return await recordAudit(event);
  } catch (error) {
    logger.warn(`Unable to write ${event.action} audit event: ${error.message}`, {
      action: event.action,
      resourceType: event.resourceType,
      resourceId: event.resourceId ? String(event.resourceId) : undefined,
    });
    return null;
  }
};

/**
 * Recalculate the TTL for existing events after an audit-retention policy
 * change. Expiry is relative to each event's createdAt, so shortening the
 * policy can retire old events immediately.
 * @param {number} retentionDays
 * @returns {Promise<number>}
 */
const applyRetentionPolicy = async (retentionDays) => {
  const ttlMs = retentionDays * 24 * 60 * 60 * 1000;
  const result = await AuditEvent.updateMany({}, [{ $set: { expireAt: { $add: ['$createdAt', ttlMs] } } }], {
    updatePipeline: true,
  });
  return result.matchedCount || 0;
};

module.exports = { recordAudit, recordAuditSafe, applyRetentionPolicy };
