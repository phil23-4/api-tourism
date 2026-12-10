// Utils
const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');

// Models
const { Review } = require('../models');

/**
 * @desc    Create New Review
 * @param   { Object } body - Body object data
 * @param   { String } attraction - Attraction ID
 * @param   { Object } user - An object contains logged in user data
 * @returns { Promise<review> }
 */
const createReview = async (reviewBody) => {
  const target = reviewBody.tour ? { tour: reviewBody.tour } : { attraction: reviewBody.attraction };
  const existingReview = await Review.findOne({ user: reviewBody.user, ...target });

  // 1) One review per user per tour/attraction
  if (existingReview) {
    throw new ApiError(httpStatus.CONFLICT, 'You have already reviewed this item. Use update instead.');
  }

  // 2) Create review
  const newReview = await Review.create(reviewBody);
  // 3) Recalculate the rating cache for the reviewed target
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

/**
 * @desc    Delete Review Using It's ID
 * @param   { String } reviewId - Review ID
 * @param   { String } userId - User ID
 * @param   { Boolean } [isAdmin] - Admins may moderate any review
 * @returns { Object<message> }
 */
const deleteReview = async (userId, reviewId, isAdmin = false) => {
  const review = await Review.findById(reviewId);
  // 1) Check if review exists
  if (!review) throw new ApiError(httpStatus.NOT_FOUND, 'Review not found!');
  // 2) Check if the one who want to update review is the review creator
  const reviewerId = review.user && review.user._id ? review.user._id : review.user;
  if (!isAdmin && reviewerId.toString() !== userId.toString()) {
    throw new ApiError(httpStatus.FORBIDDEN, `Only the original reviewer or an admin can delete review!`);
  }
  await review.deleteOne();
  await Review.calcAverageRatings(review.tour, review.attraction);
  return null;
};

module.exports = { createReview, updateReview, deleteReview };
