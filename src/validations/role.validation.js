const Joi = require('joi');

const roleKey = Joi.string()
  .trim()
  .pattern(/^[a-z][a-zA-Z0-9_-]{1,63}$/)
  .invalid('permissions')
  .required();

const permissions = Joi.array().items(Joi.string().trim().max(100)).unique();

const createRole = {
  body: Joi.object().keys({
    key: roleKey,
    name: Joi.string().trim().min(1).max(100).required(),
    description: Joi.string().trim().max(500).allow(null),
    permissions: permissions.default([]),
  }),
};

const updateRole = {
  params: Joi.object().keys({ roleKey }),
  body: Joi.object()
    .keys({
      name: Joi.string().trim().min(1).max(100),
      description: Joi.string().trim().max(500).allow(null),
      permissions,
    })
    .min(1),
};

const getRole = {
  params: Joi.object().keys({ roleKey }),
};

module.exports = { createRole, updateRole, getRole };
