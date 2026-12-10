/* eslint-disable no-param-reassign */
/**
 * Convert { gte, lte } query objects into Mongo range operators.
 * @param {Object} filter
 * @param {string[]} fields
 * @returns {Object} the same filter object
 */
const applyRangeFilter = (filter, fields) =>
  fields.reduce((result, field) => {
    const value = result[field];
    if (!value || typeof value !== 'object' || Array.isArray(value)) return result;

    const range = {};
    if (value.gte !== undefined) range.$gte = value.gte;
    if (value.lte !== undefined) range.$lte = value.lte;
    if (Object.keys(range).length) result[field] = range;
    else delete result[field];
    return result;
  }, filter);

module.exports = applyRangeFilter;
