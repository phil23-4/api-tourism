const Joi = require('joi');
const { objectId } = require('./custom.validation');

const listAssets = {
  query: Joi.object().keys({
    folder: Joi.string().trim().max(200),
    tag: Joi.string().trim().max(50),
    status: Joi.string().valid('active', 'orphaned', 'deleted'),
    search: Joi.string().trim().max(200),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const assetId = {
  params: Joi.object().keys({
    assetId: Joi.string().custom(objectId).required(),
  }),
};

const uploadAsset = {
  body: Joi.object()
    .keys({
      altText: Joi.string().trim().max(500).allow(null),
      tags: Joi.array().items(Joi.string().trim().min(1).max(50)).unique().max(50).default([]),
    })
    .default({}),
};

const updateAsset = {
  ...assetId,
  body: Joi.object()
    .keys({
      altText: Joi.string().trim().max(500).allow(null),
      tags: Joi.array().items(Joi.string().trim().min(1).max(50)).unique().max(50),
    })
    .min(1),
};

const attachAsset = {
  ...assetId,
  body: Joi.object().keys({
    resourceType: Joi.string().valid('tour', 'attraction', 'destination', 'profile').required(),
    resourceId: Joi.string().custom(objectId).required(),
    field: Joi.string().trim().min(1).max(50).required(),
  }),
};

const detachAsset = {
  params: Joi.object().keys({
    assetId: Joi.string().custom(objectId).required(),
    referenceId: Joi.string().custom(objectId).required(),
  }),
};

const cleanup = {
  body: Joi.object()
    .keys({
      dryRun: Joi.boolean().default(true),
    })
    .default({}),
};

module.exports = { listAssets, assetId, uploadAsset, updateAsset, attachAsset, detachAsset, cleanup };
