/* eslint-disable no-param-reassign */
const httpStatus = require('http-status');
const ApiError = require('../../utils/ApiError');

const unsupported = (label, reason) =>
  new ApiError(
    httpStatus.BAD_REQUEST,
    `Bulk action ${label} schema cannot be described: ${reason}`,
    true,
    '',
    'INVALID_BULK_ACTION_SCHEMA'
  );

const stringPattern = (regex) => {
  const match = /^\/(.*)\/([a-z]*)$/.exec(String(regex || ''));
  if (!match || match[2]) return null;
  return match[1];
};

const applyRule = (schema, rule, label) => {
  const { limit } = rule.args || {};
  switch (rule.name) {
    case 'trim':
    case 'lowercase':
    case 'uppercase':
      return;
    case 'integer':
      schema.type = 'integer';
      return;
    case 'min':
      if (schema.type === 'string') schema.minLength = limit;
      else if (schema.type === 'array') schema.minItems = limit;
      else schema.minimum = limit;
      return;
    case 'max':
      if (schema.type === 'string') schema.maxLength = limit;
      else if (schema.type === 'array') schema.maxItems = limit;
      else schema.maximum = limit;
      return;
    case 'length':
      if (schema.type === 'string') {
        schema.minLength = limit;
        schema.maxLength = limit;
      } else if (schema.type === 'array') {
        schema.minItems = limit;
        schema.maxItems = limit;
      } else {
        schema.minimum = limit;
        schema.maximum = limit;
      }
      return;
    case 'pattern': {
      const pattern = stringPattern(rule.args && rule.args.regex);
      if (!pattern) throw unsupported(label, 'pattern uses unsupported regular-expression flags');
      schema.pattern = pattern;
      return;
    }
    default:
      throw unsupported(label, `rule "${rule.name}" is not supported`);
  }
};

const toJsonSchema = (description, label) => {
  if (!description || !description.type) throw unsupported(label, 'type is missing');
  if (description.type === 'alternatives') {
    if (!Array.isArray(description.matches) || !description.matches.length) {
      throw unsupported(label, 'alternatives must have at least one match');
    }
    return { anyOf: description.matches.map((match) => toJsonSchema(match, label)) };
  }

  const supportedTypes = ['object', 'string', 'number', 'boolean', 'array', 'date'];
  if (!supportedTypes.includes(description.type)) {
    throw unsupported(label, `type "${description.type}" is not supported`);
  }

  const schema = { type: description.type === 'date' ? 'string' : description.type };
  if (description.type === 'date') schema.format = 'date-time';
  if (description.flags && description.flags.description) schema.description = description.flags.description;
  if (description.flags && description.flags.default !== undefined) schema.default = description.flags.default;

  if (description.flags && description.flags.only) {
    if (!Array.isArray(description.allow) || !description.allow.length) {
      throw unsupported(label, 'allowed values are missing');
    }
    schema.enum = description.allow;
  } else if (Array.isArray(description.allow) && description.allow.length) {
    if (description.allow.length === 1 && description.allow[0] === null) {
      schema.type = [schema.type, 'null'];
    } else {
      throw unsupported(label, 'mixed allowed values are not supported');
    }
  }

  if (description.type === 'object') {
    const properties = {};
    const required = [];
    Object.entries(description.keys || {}).forEach(([key, child]) => {
      properties[key] = toJsonSchema(child, `${label}.${key}`);
      if (child.flags && child.flags.presence === 'required') required.push(key);
    });
    schema.properties = properties;
    if (required.length) schema.required = required;
    schema.additionalProperties = Boolean(description.flags && description.flags.unknown);
  }

  if (description.type === 'array') {
    if (!Array.isArray(description.items) || description.items.length !== 1) {
      throw unsupported(label, 'array items must use one schema');
    }
    schema.items = toJsonSchema(description.items[0], `${label}[]`);
  }

  (description.rules || []).forEach((rule) => applyRule(schema, rule, label));
  return schema;
};

/**
 * Describe an action's Joi selection or options schema as JSON Schema for the
 * catalogue. An absent schema accepts an arbitrary object because the request
 * body itself is validated as an object.
 *
 * Unsupported Joi constructs fail action registration rather than producing a
 * catalogue description that does not match create-time validation.
 */
const describeJoiSchema = (schema, label) => {
  if (!schema) return { type: 'object', additionalProperties: true };
  if (typeof schema.describe !== 'function') throw unsupported(label, 'schema is not a Joi schema');
  return toJsonSchema(schema.describe(), label);
};

module.exports = { describeJoiSchema };
