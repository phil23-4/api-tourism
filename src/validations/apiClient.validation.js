const Joi = require('joi');
const { API_CLIENT_SCOPES } = require('../config/apiClients');

const clientId = Joi.string()
  .pattern(/^zta_[a-z0-9]{8,64}$/)
  .required();
const scope = Joi.string().valid(...API_CLIENT_SCOPES);
const clientIdParam = { params: Joi.object().keys({ clientId }) };

const createClient = {
  body: Joi.object().keys({
    name: Joi.string().trim().min(1).max(100).required(),
    description: Joi.string().trim().allow('', null).max(500),
    scopes: Joi.array().items(scope).min(1).max(API_CLIENT_SCOPES.length),
    quotaPerMinute: Joi.number().integer().min(1).max(10000),
    quotaPerDay: Joi.number().integer().min(1).max(1000000),
  }),
};

const listClients = {
  query: Joi.object().keys({
    active: Joi.boolean(),
    scope,
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const updateClient = {
  ...clientIdParam,
  body: Joi.object()
    .keys({
      name: Joi.string().trim().min(1).max(100),
      description: Joi.string().trim().allow('', null).max(500),
      scopes: Joi.array().items(scope).min(1).max(API_CLIENT_SCOPES.length),
      quotaPerMinute: Joi.number().integer().min(1).max(10000),
      quotaPerDay: Joi.number().integer().min(1).max(1000000),
      active: Joi.boolean(),
    })
    .min(1),
};

const usage = {
  ...clientIdParam,
  query: Joi.object().keys({
    days: Joi.number().integer().min(1).max(90),
  }),
};

const partnerUsage = {
  query: Joi.object().keys({
    days: Joi.number().integer().min(1).max(90),
  }),
};

const oauthToken = {
  body: Joi.object().keys({
    grant_type: Joi.string().valid('client_credentials').required(),
    client_id: Joi.string().trim().max(100),
    client_secret: Joi.string().max(200),
    scope: Joi.string().trim().max(500),
  }),
};

module.exports = {
  createClient,
  listClients,
  updateClient,
  clientIdParam,
  rotateSecret: clientIdParam,
  deactivate: clientIdParam,
  getClient: clientIdParam,
  usage,
  partnerUsage,
  oauthToken,
};
