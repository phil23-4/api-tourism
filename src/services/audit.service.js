const config = require('../config/config');
const logger = require('../config/logger');
const { AuditEvent } = require('../models');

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
const recordAudit = async ({
  action,
  resourceType,
  resourceId,
  actor = null,
  requestId = null,
  batchId = null,
  parentResourceId = null,
  reason = null,
  metadata = {},
}) =>
  AuditEvent.create({
    action,
    resourceType,
    resourceId,
    ...actorDetails(actor),
    requestId,
    batchId,
    parentResourceId,
    reason,
    metadata,
    expireAt: new Date(Date.now() + config.softDelete.auditRetentionDays * 24 * 60 * 60 * 1000),
  });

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

module.exports = { recordAudit, recordAuditSafe };
