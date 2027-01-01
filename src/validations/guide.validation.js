const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { GUIDE_PROFILE_TYPES, GUIDE_VERIFICATION_STATUSES, GUIDE_AVAILABILITY_STATUSES } = require('../config/discovery');

const listPublic = {
  query: Joi.object().keys({
    type: Joi.string().valid(...GUIDE_PROFILE_TYPES),
    language: Joi.string().trim().max(50),
    specialty: Joi.string().trim().max(80),
    availability: Joi.string().valid(...GUIDE_AVAILABILITY_STATUSES),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(50),
  }),
};

const guideId = {
  params: Joi.object().keys({
    guideId: Joi.string().custom(objectId).required(),
  }),
};

const updateMine = {
  body: Joi.object()
    .keys({
      profileType: Joi.string().valid(...GUIDE_PROFILE_TYPES),
      displayName: Joi.string().trim().allow('', null).max(100),
      bio: Joi.string().trim().allow('', null).max(2000),
      licence: Joi.object().keys({
        number: Joi.string().trim().allow('', null).max(100),
        authority: Joi.string().trim().allow('', null).max(150),
        issuedAt: Joi.date().iso().allow(null),
        expiresAt: Joi.date().iso().allow(null),
      }),
      languages: Joi.array().items(Joi.string().trim().min(1).max(50)).max(20),
      specialties: Joi.array().items(Joi.string().trim().min(1).max(80)).max(20),
      availability: Joi.object().keys({
        status: Joi.string().valid(...GUIDE_AVAILABILITY_STATUSES),
        availableFrom: Joi.date().iso().allow(null),
        availableUntil: Joi.date().iso().allow(null),
        notes: Joi.string().trim().allow('', null).max(500),
      }),
    })
    .min(1),
};

const listAdmin = {
  query: Joi.object().keys({
    status: Joi.string().valid(...GUIDE_VERIFICATION_STATUSES),
    type: Joi.string().valid(...GUIDE_PROFILE_TYPES),
    language: Joi.string().trim().max(50),
    specialty: Joi.string().trim().max(80),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const decision = {
  ...guideId,
  body: Joi.object().keys({
    reason: Joi.string().trim().min(1).max(500).required(),
  }),
};

module.exports = { listPublic, guideId, updateMine, listAdmin, decision, verify: guideId };
