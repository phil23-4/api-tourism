const Joi = require('joi');
const { objectId } = require('./custom.validation');

const roleKeys = Joi.array()
  .items(
    Joi.string()
      .trim()
      .pattern(/^[a-z][a-zA-Z0-9_-]{1,63}$/)
  )
  .unique();

const updatePolicy = {
  body: Joi.object()
    .keys({
      mfa: Joi.object()
        .keys({
          requiredRoles: roleKeys,
          challengeExpiryMinutes: Joi.number().integer().min(1).max(30),
          maxAttempts: Joi.number().integer().min(1).max(10),
        })
        .min(1),
      adminIpAllowlist: Joi.object()
        .keys({
          enabled: Joi.boolean(),
          cidrs: Joi.array().items(Joi.string().trim().max(64)).unique(),
          roles: roleKeys,
        })
        .min(1),
      session: Joi.object()
        .keys({
          accessTokenMinutes: Joi.number().integer().min(5).max(720),
          refreshTokenDays: Joi.number().integer().min(1).max(365),
          idleTimeoutMinutes: Joi.number().integer().min(0).max(10080),
          maxActiveSessions: Joi.number().integer().min(0).max(100),
        })
        .min(1),
      audit: Joi.object()
        .keys({
          retentionDays: Joi.number().integer().min(1).max(3650),
        })
        .min(1),
    })
    .min(1),
};

const createAuditExport = {
  body: Joi.object().keys({
    format: Joi.string().valid('csv', 'jsonl').default('csv'),
    filters: Joi.object().keys({
      from: Joi.date().iso(),
      to: Joi.date().iso(),
      action: Joi.string().trim().max(120),
      resourceType: Joi.string().trim().max(100),
      actorId: Joi.string().custom(objectId),
      resourceId: Joi.string().custom(objectId),
    }),
  }),
};

module.exports = { updatePolicy, createAuditExport };
