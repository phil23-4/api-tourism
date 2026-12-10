const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');

/**
 * Query for destinations within a certain radius
 * @param {Object} destinationParams
 * @returns {Promise<Model>}
 */
const parseCoordinates = ({ latLng }) => {
  if (typeof latLng !== 'string') {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Please provide latitude and longitude in the format lat,lng');
  }

  const [lat, lng] = latLng.split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Please provide a valid latitude and longitude');
  }

  return { lat, lng };
};

const getPlacesWithin = async (Model, destinationParams) => {
  // "/places-within/233/center/34.111745,-118.113491/unit/mi",
  const { distance, unit } = destinationParams;
  const { lat, lng } = parseCoordinates(destinationParams);
  const radiusKm = Number(distance);
  if (!Number.isFinite(radiusKm) || radiusKm <= 0) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Please provide a positive distance');
  }

  const radius = unit === 'mi' ? radiusKm / 3963.2 : radiusKm / 6378.1;

  // GeoJSON coordinates are [longitude, latitude]. The route receives lat,lng.
  const places = await Model.find({
    location: { $geoWithin: { $centerSphere: [[lng, lat], radius] } },
  });
  return places;
};

const getDistances = async (Model, destinationParams, { match = {} } = {}) => {
  // "/distances/34.111745,-118.113491/unit/mi",
  const { unit } = destinationParams;
  const { lat, lng } = parseCoordinates(destinationParams);
  const multiplier = unit === 'mi' ? 0.000621371 : 0.001;

  const distances = await Model.aggregate([
    {
      $geoNear: {
        // GeoJSON coordinates are [longitude, latitude]
        near: { type: 'Point', coordinates: [lng, lat] },
        distanceField: 'distance',
        distanceMultiplier: multiplier,
        spherical: true,
      },
    },
    { $match: match },
    {
      $project: {
        distance: 1,
        name: 1,
      },
    },
  ]);
  return distances;
};

module.exports = {
  getPlacesWithin,
  getDistances,
};
