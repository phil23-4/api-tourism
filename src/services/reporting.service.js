const httpStatus = require('http-status');
const { SavedReportView } = require('../models');
const ApiError = require('../utils/ApiError');
const roleService = require('./role.service');
const auditService = require('./audit.service');
const {
  findReportDefinition,
  getReportDefinition,
  listReportDefinitions,
  prepareReportParameters,
  publicReportDefinition,
} = require('./reports/reportRegistry');

const MAX_VIEWS_PER_OWNER = 50;

const ownerIdOf = (actor) => actor._id || actor.id;

const viewNotFound = () =>
  new ApiError(httpStatus.NOT_FOUND, 'Saved report view not found', true, '', 'REPORT_VIEW_NOT_FOUND');

const viewStale = (message = 'Report definition changed; re-save the view against the current definition') =>
  new ApiError(httpStatus.CONFLICT, message, true, '', 'REPORT_VIEW_STALE');

const assertCanReadReport = async (actor, definition) => {
  const granted = await roleService.getUserPermissions(actor);
  if (!granted.has(definition.permission)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED');
  }
};

const normalizeName = (name) => name.trim().replace(/\s+/g, ' ');

const nameKeyFor = (name) => normalizeName(name).toLowerCase();

const publicResolvedParameters = (resolved) => ({
  ...resolved,
  from: resolved.from.toISOString(),
  to: resolved.to.toISOString(),
});

const runDefinition = async (definition, parameters) => {
  const { resolved } = prepareReportParameters(definition, parameters);
  const data = await definition.execute(resolved);
  return {
    key: definition.key,
    version: definition.version,
    parameters: publicResolvedParameters(resolved),
    data,
  };
};

const presentView = (view) => {
  const result = typeof view.toJSON === 'function' ? view.toJSON() : view;
  const definition = findReportDefinition(view.reportKey);
  return {
    ...result,
    stale: !definition || definition.version !== view.definitionVersion,
  };
};

const listReports = async ({ actor }) => {
  const granted = await roleService.getUserPermissions(actor);
  return listReportDefinitions()
    .filter((definition) => granted.has(definition.permission))
    .map(publicReportDefinition);
};

const runReport = async ({ reportKey, parameters = {}, actor }) => {
  const definition = getReportDefinition(reportKey);
  await assertCanReadReport(actor, definition);
  return runDefinition(definition, parameters);
};

const getOwnedView = async ({ viewId, actor }) => {
  const view = await SavedReportView.findOne({ _id: viewId, owner: ownerIdOf(actor) });
  if (!view) throw viewNotFound();
  return view;
};

const assertNameAvailable = async ({ owner, reportKey, nameKey, excludeId = null }) => {
  const filter = { owner, reportKey, nameKey };
  if (excludeId) filter._id = { $ne: excludeId };
  if (await SavedReportView.exists(filter)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'A saved view with that name already exists',
      true,
      '',
      'REPORT_VIEW_NAME_TAKEN'
    );
  }
};

const clearOtherDefaults = async ({ owner, reportKey, excludeId = null }) => {
  const filter = { owner, reportKey, isDefault: true };
  if (excludeId) filter._id = { $ne: excludeId };
  await SavedReportView.updateMany(filter, { $set: { isDefault: false } });
};

const duplicateKeyError = (error) => {
  if (error && error.code === 11000) {
    if (error.keyPattern && error.keyPattern.isDefault) {
      return new ApiError(
        httpStatus.CONFLICT,
        'Another default view already exists for this report',
        true,
        '',
        'REPORT_VIEW_DEFAULT_CONFLICT'
      );
    }
    return new ApiError(
      httpStatus.CONFLICT,
      'A saved view with that name already exists',
      true,
      '',
      'REPORT_VIEW_NAME_TAKEN'
    );
  }
  return error;
};

const listViews = async ({ actor, reportKey } = {}) => {
  if (reportKey) {
    const definition = getReportDefinition(reportKey);
    await assertCanReadReport(actor, definition);
  }
  const filter = { owner: ownerIdOf(actor) };
  if (reportKey) filter.reportKey = reportKey;
  const views = await SavedReportView.find(filter).sort({ isDefault: -1, updatedAt: -1, _id: -1 });
  return views.map(presentView);
};

const createView = async ({ actor, name, reportKey, parameters = {}, isDefault = false, requestId = null }) => {
  const definition = getReportDefinition(reportKey);
  await assertCanReadReport(actor, definition);
  const owner = ownerIdOf(actor);
  if ((await SavedReportView.countDocuments({ owner })) >= MAX_VIEWS_PER_OWNER) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `At most ${MAX_VIEWS_PER_OWNER} saved report views are allowed per user`,
      true,
      '',
      'REPORT_VIEW_LIMIT'
    );
  }
  const cleanName = normalizeName(name);
  const nameKey = nameKeyFor(cleanName);
  await assertNameAvailable({ owner, reportKey, nameKey });
  const { stored } = prepareReportParameters(definition, parameters);

  if (isDefault) await clearOtherDefaults({ owner, reportKey });
  let view;
  try {
    view = await SavedReportView.create({
      owner,
      reportKey,
      name: cleanName,
      nameKey,
      parameters: stored,
      definitionVersion: definition.version,
      isDefault,
    });
  } catch (error) {
    throw duplicateKeyError(error);
  }

  await auditService.recordAuditSafe({
    action: 'report_view.created',
    resourceType: 'saved_report_view',
    resourceId: view._id,
    actor,
    requestId,
    metadata: {
      reportKey,
      name: cleanName,
      isDefault,
      definitionVersion: definition.version,
      parameterKeys: Object.keys(stored),
    },
  });
  return presentView(view);
};

const getView = async ({ viewId, actor }) => presentView(await getOwnedView({ viewId, actor }));

const updateView = async ({ viewId, actor, updates = {}, requestId = null }) => {
  const view = await getOwnedView({ viewId, actor });
  const definition = findReportDefinition(view.reportKey);
  if (!definition) throw viewStale('Report definition is no longer available; create a new view from an available report');
  await assertCanReadReport(actor, definition);

  const changed = Object.keys(updates);
  if (updates.name !== undefined) {
    const cleanName = normalizeName(updates.name);
    const nameKey = nameKeyFor(cleanName);
    await assertNameAvailable({
      owner: view.owner,
      reportKey: view.reportKey,
      nameKey,
      excludeId: view._id,
    });
    view.name = cleanName;
    view.nameKey = nameKey;
  }
  if (updates.parameters !== undefined) {
    const { stored } = prepareReportParameters(definition, updates.parameters);
    view.parameters = stored;
    view.definitionVersion = definition.version;
  }
  if (updates.isDefault !== undefined) {
    if (updates.isDefault) {
      await clearOtherDefaults({ owner: view.owner, reportKey: view.reportKey, excludeId: view._id });
    }
    view.isDefault = updates.isDefault;
  }

  try {
    await view.save();
  } catch (error) {
    throw duplicateKeyError(error);
  }

  await auditService.recordAuditSafe({
    action: 'report_view.updated',
    resourceType: 'saved_report_view',
    resourceId: view._id,
    actor,
    requestId,
    metadata: {
      reportKey: view.reportKey,
      name: view.name,
      isDefault: view.isDefault,
      definitionVersion: view.definitionVersion,
      fields: changed,
    },
  });
  return presentView(view);
};

const deleteView = async ({ viewId, actor, requestId = null }) => {
  const view = await SavedReportView.findOneAndDelete({ _id: viewId, owner: ownerIdOf(actor) });
  if (!view) throw viewNotFound();
  await auditService.recordAuditSafe({
    action: 'report_view.deleted',
    resourceType: 'saved_report_view',
    resourceId: view._id,
    actor,
    requestId,
    metadata: { reportKey: view.reportKey, name: view.name },
  });
  return view;
};

const runView = async ({ viewId, actor }) => {
  const view = await getOwnedView({ viewId, actor });
  const definition = findReportDefinition(view.reportKey);
  if (!definition) {
    throw viewStale('Report definition is no longer available; create a new view from an available report');
  }
  await assertCanReadReport(actor, definition);
  if (view.definitionVersion !== definition.version) throw viewStale();
  const report = await runDefinition(definition, view.parameters);
  return { report, view: presentView(view) };
};

module.exports = {
  MAX_VIEWS_PER_OWNER,
  listReports,
  runReport,
  listViews,
  createView,
  getView,
  updateView,
  deleteView,
  runView,
};
