// Utils
const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');

// Models
const { Review, Tour, Attraction, Booking } = require('../models');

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

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const hasActivityEnded = (booking, tour) => {
  const departureTime = new Date(booking.departureDate).getTime();
  const durationDays = Number(tour && tour.duration) || 0;
  if (!Number.isFinite(departureTime)) return false;
  return departureTime + durationDays * MS_PER_DAY <= Date.now();
};

const ensureEligibleBooking = async ({ tour, attraction, user }) => {
  const completedBookingFilter = { user, status: 'completed', completedAt: { $ne: null } };

  if (tour) {
    const bookings = await Booking.find({ ...completedBookingFilter, tour }).populate('tour', 'duration attraction');
    if (!bookings.length) {
      throw new ApiError(
        httpStatus.FORBIDDEN,
        'You can only review a tour you have completed a booking for',
        true,
        '',
        'REVIEW_BOOKING_REQUIRED'
      );
    }
    if (!bookings.some((booking) => booking.tour && hasActivityEnded(booking, booking.tour))) {
      throw new ApiError(
        httpStatus.FORBIDDEN,
        'You can only review a tour after the activity has ended',
        true,
        '',
        'REVIEW_ACTIVITY_NOT_COMPLETED'
      );
    }
    return;
  }

  const bookings = await Booking.find(completedBookingFilter).populate('tour', 'duration attraction');
  const targetBookings = bookings.filter(
    (booking) => booking.tour && String(booking.tour.attraction) === String(attraction)
  );
  if (!targetBookings.length) {
    throw new ApiError(
      httpStatus.FORBIDDEN,
      'You can only review an attraction you have completed a booking for',
      true,
      '',
      'REVIEW_BOOKING_REQUIRED'
    );
  }
  if (!targetBookings.some((booking) => hasActivityEnded(booking, booking.tour))) {
    throw new ApiError(
      httpStatus.FORBIDDEN,
      'You can only review an attraction after the activity has ended',
      true,
      '',
      'REVIEW_ACTIVITY_NOT_COMPLETED'
    );
  }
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

  // 2) The caller must have a completed booking for the target whose activity has ended
  await ensureEligibleBooking(reviewBody);

  const target = reviewBody.tour ? { tour: reviewBody.tour } : { attraction: reviewBody.attraction };
  const existingReview = await Review.findOne({ user: reviewBody.user, ...target });

  // 3) One review per user per tour/attraction
  if (existingReview) {
    throw new ApiError(httpStatus.CONFLICT, 'You have already reviewed this item. Use update instead.');
  }

  // 4) Create review
  const newReview = await Review.create(reviewBody);
  // 5) Recalculate the rating cache for the reviewed target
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
