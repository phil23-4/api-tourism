// Utils
const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');

// Models
const { Review, Tour, Attraction } = require('../models');

const ensureTargetExists = async ({ tour, attraction }) => {
  if (tour && attraction) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Review must target either a tour or an attraction, not both');
  }
  if (tour) {
    const tourExists = await Tour.countDocuments({ _id: tour });
    if (!tourExists) throw new ApiError(httpStatus.NOT_FOUND, 'Tour not found');
    return;
  }
  if (attraction) {
    const attractionExists = await Attraction.countDocuments({ _id: attraction });
    if (!attractionExists) throw new ApiError(httpStatus.NOT_FOUND, 'Attraction not found');
    return;
  }
  throw new ApiError(httpStatus.BAD_REQUEST, 'Review must target a tour or an attraction');
};

/**
 * @desc    Create New Review
 * @param   { Object } body - Body object data
 * @param   { String } attraction - Attraction ID
 * @param   { Object } user - An object contains logged in user data
 * @returns { Promise<review> }
 */
const createReview = async (reviewBody) => {
  // 1) Reject orphan reviews and ambiguous targets before touching the rating cache
  await ensureTargetExists(reviewBody);

  const target = reviewBody.tour ? { tour: reviewBody.tour } : { attraction: reviewBody.attraction };
  const existingReview = await Review.findOne({ user: reviewBody.user, ...target });

  // 2) One review per user per tour/attraction
  if (existingReview) {
    throw new ApiError(httpStatus.CONFLICT, 'You have already reviewed this item. Use update instead.');
  }

  // 3) Create review
  const newReview = await Review.create(reviewBody);
  // 4) Recalculate the rating cache for the reviewed target
  await Review.calcAverageRatings(newReview.tour, newReview.attraction);

  return newReview;
};

/**
 * @desc    Update Review Using It's ID
 * @param   { String } userId - userId
 * @param   { String } reviewId - Review ID
 * @param   { Object } body - Body object data
 * @returns { Object<updatedReview> }
 */
const updateReview = async (userId, reviewId, updateBody) => {
  // const { review, rating } = updateBody;

  const review = await Review.findById(reviewId);

  // 1) Check if review exists
  if (!review) throw new ApiError(httpStatus.NOT_FOUND, 'Review does not exist!');

  // 2) Check if the one who want to update review is the review creator
  const reviewerId = review.user && review.user._id ? review.user._id : review.user;
  if (reviewerId.toString() !== userId.toString()) {
    throw new ApiError(httpStatus.FORBIDDEN, `You're not the original reviewer`);
  }
  Object.assign(review, updateBody);
  await review.save();
  await Review.calcAverageRatings(review.tour, review.attraction);
  return review;
};

module.exports = { createReview, updateReview };
