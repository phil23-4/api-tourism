const Joi = require('joi');
const { objectId } = require('./custom.validation');

const listApprovals = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'approved', 'rejected', 'cancelled', 'expired'),
    action: Joi.string().max(100),
    operation: Joi.string().custom(objectId),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getApproval = {
  params: Joi.object().keys({
    approvalId: Joi.string().custom(objectId).required(),
  }),
};

const decideApproval = {
  ...getApproval,
  body: Joi.object()
    .keys({
      reason: Joi.string().trim().max(1000).allow(null),
    })
    .default({}),
};

module.exports = { listApprovals, getApproval, decideApproval };
