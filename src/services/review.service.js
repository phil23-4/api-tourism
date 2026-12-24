// Utils
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const ApiError = require('../utils/ApiError');
const { hashIdempotencyKey } = require('../utils/idempotencyKey');

// Models
const { Review, ReviewReport, Tour, Attraction, Booking } = require('../models');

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
const createReview = async (reviewBody, idempotencyKey = null) => {
  const scopedIdempotencyKey = hashIdempotencyKey(idempotencyKey);
  if (!mongoose.isValidObjectId(reviewBody.user)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid user identifier', true, '', 'INVALID_ID');
  }
  const reviewerId = new mongoose.Types.ObjectId(String(reviewBody.user));
  if (scopedIdempotencyKey) {
    const prior = await Review.findOne({ user: reviewerId, idempotencyKey: scopedIdempotencyKey });
    if (prior) return prior;
  }
  // 1) Reject orphan reviews and ambiguous targets before touching the rating cache
  await ensureTargetExists(reviewBody);

  // 2) The caller must have a completed booking for the target whose activity has ended
  await ensureEligibleBooking(reviewBody);

  const target = reviewBody.tour ? { tour: reviewBody.tour } : { attraction: reviewBody.attraction };
  const existingReview = await Review.findOne({ user: reviewerId, ...target });

  // 3) One review per user per tour/attraction
  if (existingReview) {
    throw new ApiError(httpStatus.CONFLICT, 'You have already reviewed this item. Use update instead.');
  }

  // 4) Create review
  let newReview;
  try {
    newReview = await Review.create({ ...reviewBody, user: reviewerId, idempotencyKey: scopedIdempotencyKey });
  } catch (error) {
    if (scopedIdempotencyKey && error.code === 11000) {
      const prior = await Review.findOne({ user: reviewerId, idempotencyKey: scopedIdempotencyKey });
      if (prior) return prior;
    }
    throw error;
  }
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

const reviewAuthorId = (review) => (review.user && review.user._id ? review.user._id : review.user);

/**
 * Report a review for moderation.
 * @param {Object} reporter - Authenticated user
 * @param {string} reviewId
 * @param {Object} payload - reason and optional details
 * @returns {Promise<{report: ReviewReport, review: Review}>}
 */
const reportReview = async (reporter, reviewId, payload) => {
  const review = await Review.findById(reviewId);
  if (!review) throw new ApiError(httpStatus.NOT_FOUND, 'Review not found');
  if (reviewAuthorId(review).toString() === reporter.id.toString()) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You cannot report your own review', true, '', 'CANNOT_REPORT_OWN_REVIEW');
  }
  const existing = await ReviewReport.findOne({ review: review._id, reporter: reporter.id });
  if (existing) {
    throw new ApiError(httpStatus.CONFLICT, 'You have already reported this review', true, '', 'REVIEW_ALREADY_REPORTED');
  }
  let report;
  try {
    report = await ReviewReport.create({
      review: review._id,
      reporter: reporter.id,
      reason: payload.reason,
      details: payload.details || null,
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(httpStatus.CONFLICT, 'You have already reported this review', true, '', 'REVIEW_ALREADY_REPORTED');
    }
    throw error;
  }
  if (review.status === 'published') review.status = 'flagged';
  review.reportedCount = (review.reportedCount || 0) + 1;
  await review.save();
  return { report, review };
};

const listReports = (filter, options) =>
  ReviewReport.paginate(filter, {
    ...options,
    populate: 'review,reporter',
  });

/**
 * Resolve or dismiss a moderation report and optionally hide/restore the review.
 * @param {Object} actor - Admin user
 * @param {string} reportId
 * @param {Object} payload - status (resolved|dismissed), action (hide|restore|none), resolution
 * @returns {Promise<Object>}
 */
const resolveReport = async (actor, reportId, payload) => {
  const report = await ReviewReport.findById(reportId);
  if (!report) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Review report not found', true, '', 'REVIEW_REPORT_NOT_FOUND');
  }
  if (report.status !== 'pending') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Review report has already been resolved',
      true,
      '',
      'REVIEW_REPORT_ALREADY_RESOLVED'
    );
  }
  const action = payload.action || (payload.status === 'resolved' ? 'hide' : 'none');
  const review = await Review.findById(report.review);
  let previousStatus = null;
  let statusChanged = false;
  if (action === 'hide' || action === 'restore') {
    if (!review) throw new ApiError(httpStatus.NOT_FOUND, 'Review not found');
    const targetStatus = action === 'hide' ? 'hidden' : 'published';
    previousStatus = review.status;
    if (review.status !== targetStatus) {
      review.status = targetStatus;
      if (targetStatus === 'hidden') {
        review.moderatedAt = new Date();
        review.moderatedBy = actor.id;
        review.moderationReason = payload.resolution || report.reason;
      }
      await review.save();
      await Review.calcAverageRatings(review.tour, review.attraction);
      statusChanged = true;
    }
  }
  report.status = payload.status;
  report.resolution = payload.resolution || null;
  report.resolvedBy = actor.id;
  report.resolvedAt = new Date();
  await report.save();
  return { report, review, previousStatus, statusChanged, action };
};

/**
 * Directly moderate a review's visibility.
 * @param {Object} actor - Admin user
 * @param {string} reviewId
 * @param {Object} payload - status (published|hidden) and optional reason
 * @returns {Promise<Object>}
 */
const setReviewStatus = async (actor, reviewId, payload) => {
  const review = await Review.findById(reviewId);
  if (!review) throw new ApiError(httpStatus.NOT_FOUND, 'Review not found');
  const previousStatus = review.status;
  const changed = previousStatus !== payload.status;
  if (changed) {
    review.status = payload.status;
    if (payload.status === 'hidden') {
      review.moderatedAt = new Date();
      review.moderatedBy = actor.id;
      review.moderationReason = payload.reason || null;
    }
    await review.save();
    await Review.calcAverageRatings(review.tour, review.attraction);
  }
  return { review, previousStatus, changed };
};

module.exports = {
  createReview,
  updateReview,
  reportReview,
  listReports,
  resolveReport,
  setReviewStatus,
};
