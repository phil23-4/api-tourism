const httpStatus = require('http-status');
const config = require('../../config/config');
const ApiError = require('../../utils/ApiError');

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
  return Object.freeze({
    key,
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
  [...definitions.values()].map(({ key, resourceType, requiresApproval }) => ({
    key,
    resourceType,
    requiresApproval: typeof requiresApproval === 'function' ? 'conditional' : requiresApproval,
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
