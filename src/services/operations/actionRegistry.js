const httpStatus = require('http-status');
const config = require('../../config/config');
const ApiError = require('../../utils/ApiError');
const { describeJoiSchema } = require('./schemaDescriptor');

const definitions = new Map();

const invalid = (message) => new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'BULK_ACTION_INVALID');

const normalizeDefinition = (definition) => {
  if (!definition || typeof definition !== 'object') throw invalid('Bulk action definition is required');
  const {
    key,
    resourceType,
    resolveItems,
    executeItem,
    requiresApproval = false,
    requiredApprovals = 1,
    approvalTtlHours = config.approvals.defaultTtlHours,
    maxItems = config.operations.maxItems,
    permission = null,
    selectionSchema = null,
    optionsSchema = null,
    label = key,
    description = null,
  } = definition;
  if (!key || typeof key !== 'string') throw invalid('Bulk action key is required');
  if (!resourceType || typeof resourceType !== 'string') throw invalid('Bulk action resourceType is required');
  if (typeof resolveItems !== 'function') throw invalid('Bulk action resolveItems must be a function');
  if (typeof executeItem !== 'function') throw invalid('Bulk action executeItem must be a function');
  if (typeof requiresApproval !== 'boolean' && typeof requiresApproval !== 'function') {
    throw invalid('Bulk action requiresApproval must be a boolean or function');
  }
  if (!Number.isInteger(requiredApprovals) || requiredApprovals < 1 || requiredApprovals > 10) {
    throw invalid('Bulk action requiredApprovals must be between 1 and 10');
  }
  if (!Number.isInteger(approvalTtlHours) || approvalTtlHours < 1) {
    throw invalid('Bulk action approvalTtlHours must be a positive integer');
  }
  if (!Number.isInteger(maxItems) || maxItems < 1) {
    throw invalid('Bulk action maxItems must be a positive integer');
  }
  if (permission !== null && typeof permission !== 'string') {
    throw invalid('Bulk action permission must be a permission key or null');
  }
  if (typeof label !== 'string' || !label.trim()) throw invalid('Bulk action label must be a non-empty string');
  if (description !== null && typeof description !== 'string') {
    throw invalid('Bulk action description must be a string or null');
  }
  const selectionJsonSchema = describeJoiSchema(selectionSchema, `${key}.selection`);
  const optionsJsonSchema = describeJoiSchema(optionsSchema, `${key}.options`);
  return Object.freeze({
    key,
    label: label.trim(),
    description,
    resourceType,
    resolveItems,
    executeItem,
    requiresApproval,
    requiredApprovals,
    approvalTtlHours,
    maxItems,
    permission,
    selectionSchema,
    optionsSchema,
    selectionJsonSchema,
    optionsJsonSchema,
  });
};

const registerAction = (definition) => {
  const normalized = normalizeDefinition(definition);
  definitions.set(normalized.key, normalized);
  return normalized;
};

const unregisterAction = (key) => definitions.delete(key);

const getAction = (key) => definitions.get(key) || null;

const requireAction = (key) => {
  const action = getAction(key);
  if (!action) {
    throw new ApiError(httpStatus.BAD_REQUEST, `Unknown bulk action: ${key}`, true, '', 'UNKNOWN_BULK_ACTION');
  }
  return action;
};

const listActions = () =>
  [...definitions.values()]
    .sort((left, right) => left.key.localeCompare(right.key))
    .map((action) => ({
      key: action.key,
      label: action.label,
      description: action.description,
      resourceType: action.resourceType,
      permissions: action.permission ? [action.permission] : [],
      requiresApproval: typeof action.requiresApproval === 'function' ? 'conditional' : action.requiresApproval,
      requiredApprovals: action.requiredApprovals,
      approvalTtlHours: action.approvalTtlHours,
      maxItems: action.maxItems,
      supportsDryRun: true,
      selectionSchema: action.selectionJsonSchema,
      optionsSchema: action.optionsJsonSchema,
    }));

const clearActionsForTests = () => definitions.clear();

module.exports = {
  registerAction,
  unregisterAction,
  getAction,
  requireAction,
  listActions,
  clearActionsForTests,
};
