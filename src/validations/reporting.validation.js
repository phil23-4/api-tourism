const Joi = require('joi');
const { objectId } = require('./custom.validation');

const reportKey = Joi.string().trim().min(1).max(100);
const viewName = Joi.string().trim().min(1).max(100);

const runReport = {
  params: Joi.object().keys({
    reportKey: reportKey.required(),
  }),
};

const reportViewId = {
  params: Joi.object().keys({
    viewId: Joi.string().custom(objectId).required(),
  }),
};

const listViews = {
  query: Joi.object().keys({
    reportKey,
  }),
};

const createView = {
  body: Joi.object().keys({
    reportKey: reportKey.required(),
    name: viewName.required(),
    parameters: Joi.object().unknown(true).default({}),
    isDefault: Joi.boolean().default(false),
  }),
};

const updateView = {
  ...reportViewId,
  body: Joi.object()
    .keys({
      name: viewName,
      parameters: Joi.object().unknown(true),
      isDefault: Joi.boolean(),
    })
    .min(1),
};

module.exports = { runReport, reportViewId, listViews, createView, updateView };
