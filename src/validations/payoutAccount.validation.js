const Joi = require('joi');
const { objectId } = require('./custom.validation');

const startOnboarding = {
  body: Joi.object().keys({
    user: Joi.string().custom(objectId),
  }),
};

const getAccount = {
  params: Joi.object().keys({
    accountId: Joi.string().custom(objectId).required(),
  }),
};

const listAccounts = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'onboarding', 'active', 'restricted', 'disabled'),
    provider: Joi.string().valid('stripe_connect'),
    user: Joi.string().custom(objectId),
    sortBy: Joi.string(),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
  }),
};

module.exports = { startOnboarding, getAccount, listAccounts };
