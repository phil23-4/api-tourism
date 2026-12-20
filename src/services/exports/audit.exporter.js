const Joi = require('joi');
const { AuditEvent } = require('../../models');
const { registerExporter } = require('./registry');

registerExporter({
  kind: 'audit.events',
  permission: 'audit.export',
  readPermission: 'audit.read',
  description: 'Append-only audit events for a date range',
  filtersSchema: Joi.object({
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    action: Joi.string().max(120),
    resourceType: Joi.string().max(100),
    actorId: Joi.string().hex().length(24),
    resourceId: Joi.string().hex().length(24),
  }),
  columns: [
    'createdAt',
    'action',
    'resourceType',
    'resourceId',
    'actorId',
    'actorRole',
    'requestId',
    'batchId',
    'reason',
    'metadata',
  ],
  async *iterate(filters = {}) {
    const query = {};
    if (filters.from || filters.to) {
      query.createdAt = {};
      if (filters.from) query.createdAt.$gte = filters.from;
      if (filters.to) query.createdAt.$lte = filters.to;
    }
    ['action', 'resourceType', 'actorId', 'resourceId'].forEach((key) => {
      if (filters[key]) query[key] = filters[key];
    });
    const cursor = AuditEvent.find(query).sort({ createdAt: 1, _id: 1 }).lean().cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const event of cursor) {
      yield {
        createdAt: event.createdAt,
        action: event.action,
        resourceType: event.resourceType,
        resourceId: event.resourceId,
        actorId: event.actorId,
        actorRole: event.actorRole,
        requestId: event.requestId,
        batchId: event.batchId,
        reason: event.reason,
        metadata: event.metadata,
      };
    }
  },
});
