/* eslint-disable no-param-reassign */
const httpStatus = require('http-status');
const ApiError = require('../../utils/ApiError');
const {
  parseSortBy,
  withIdTieBreaker,
  sortToString,
  assertSupportedSort,
  encodeCursor,
  decodeCursor,
  buildCursorFilter,
  combineFilters,
} = require('../../utils/cursor');

const applyPopulate = (query, populate) => {
  let result = query;
  populate.split(',').forEach((populateOption) => {
    result = result.populate(
      populateOption
        .split('.')
        .reverse()
        .reduce((a, b) => ({ path: b, populate: a }))
    );
  });
  return result;
};

const paginate = (schema) => {
  /**
   * @typedef {Object} QueryResult
   * @property {Document[]} results - Results found
   * @property {number} page - Current page
   * @property {number} limit - Maximum number of results per page
   * @property {number} totalPages - Total number of pages
   * @property {number} totalResults - Total number of documents
   */
  /**
   * Query for documents with pagination
   * @param {Object} [filter] - Mongo filter
   * @param {Object} [options] - Query options
   * @param {string} [options.sortBy] - Sorting criteria using the format: sortField:(desc|asc). Multiple sorting criteria should be separated by commas (,)
   * @param {string} [options.populate] - Populate data fields. Hierarchy of fields should be separated by (.). Multiple populating criteria should be separated by commas (,)
   * @param {number} [options.limit] - Maximum number of results per page (default = 10)
   * @param {number} [options.page] - Current page (default = 1)
   * @param {string} [options.cursor] - Opaque cursor from a previous cursor-mode response
   * @param {string} [options.pagination] - Set to 'cursor' to start cursor pagination without a page count
   * @returns {Promise<QueryResult>}
   */
  schema.statics.paginate = async function (filter, options = {}) {
    // Offset pagination is only stable when the sort is total. Append the
    // unique _id in the same direction as the final criterion.
    const sort = withIdTieBreaker(parseSortBy(options.sortBy));
    const sortQuery = sortToString(sort);

    const limit = options.limit && parseInt(options.limit, 10) > 0 ? parseInt(options.limit, 10) : 10;
    const useCursor = options.pagination === 'cursor' || Boolean(options.cursor);
    if (useCursor && (options.page || options.pagination === 'page')) {
      throw new ApiError(
        httpStatus.BAD_REQUEST,
        'Use either page or cursor pagination, not both',
        true,
        '',
        'VALIDATION_ERROR'
      );
    }

    if (useCursor) {
      assertSupportedSort(this, sort);
      let findFilter = filter || {};
      if (options.cursor) {
        const decoded = decodeCursor(options.cursor, this, sort);
        findFilter = combineFilters(findFilter, buildCursorFilter(decoded));
      }
      let query = this.find(findFilter)
        .sort(sortQuery)
        .limit(limit + 1);
      // Cursor values come from the sort fields. Some schemas (for example
      // Tour.createdAt) exclude them by default, so force-select only those.
      const excludedSortFields = sort
        .map(({ field }) => field)
        .filter((field) => {
          if (field === '_id') return false;
          const schemaPath = this.schema.path(field);
          return Boolean(schemaPath && schemaPath.options && schemaPath.options.select === false);
        });
      if (excludedSortFields.length) query = query.select(excludedSortFields.map((field) => `+${field}`).join(' '));
      if (options.populate) query = applyPopulate(query, options.populate);
      const docs = await query.exec();
      const hasMore = docs.length > limit;
      const results = docs.slice(0, limit);
      return {
        results,
        limit,
        nextCursor: hasMore ? encodeCursor(results[results.length - 1], sort) : null,
      };
    }

    const page = options.page && parseInt(options.page, 10) > 0 ? parseInt(options.page, 10) : 1;
    const skip = (page - 1) * limit;

    const countPromise = this.countDocuments(filter).exec();
    let docsPromise = this.find(filter).sort(sortQuery).skip(skip).limit(limit);

    if (options.populate) {
      docsPromise = applyPopulate(docsPromise, options.populate);
    }

    docsPromise = docsPromise.exec();

    return Promise.all([countPromise, docsPromise]).then((values) => {
      const [totalResults, results] = values;
      const totalPages = Math.ceil(totalResults / limit);
      const result = {
        results,
        page,
        limit,
        totalPages,
        totalResults,
      };
      return Promise.resolve(result);
    });
  };
};

module.exports = paginate;
