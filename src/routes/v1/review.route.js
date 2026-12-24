const express = require('express');
const { reviewController } = require('../../controllers');
const validate = require('../../middlewares/validate');
const auth = require('../../middlewares/auth');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const { reviewValidation } = require('../../validations');

const router = express.Router({ mergeParams: true });

router
  .route('/')
  .post(
    auth('createReview'),
    idempotencyRequestLimiter,
    idempotency,
    validate(reviewValidation.createReview),
    reviewController.createReview
  )
  .get(auth('manageReviews'), validate(reviewValidation.getReviews), reviewController.getReviews);

router.route('/reports').get(auth('manageUsers'), validate(reviewValidation.listReports), reviewController.listReports);
router.patch(
  '/reports/:reportId',
  auth('manageUsers'),
  validate(reviewValidation.resolveReport),
  reviewController.resolveReport
);

router.post('/:reviewId/report', auth(), validate(reviewValidation.reportReview), reviewController.reportReview);
router.patch(
  '/:reviewId/status',
  auth('manageUsers'),
  validate(reviewValidation.setReviewStatus),
  reviewController.setReviewStatus
);

router
  .route('/:reviewId')
  .get(auth('manageReviews'), validate(reviewValidation.getReview), reviewController.getReview)
  .patch(auth('manageReviews'), validate(reviewValidation.updateReview), reviewController.updateReview)
  .delete(auth('deleteReview'), validate(reviewValidation.deleteReview), reviewController.deleteReview);
module.exports = router;
