const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const deletionBatchValidation = require('../../validations/deletionBatch.validation');
const deletionBatchController = require('../../controllers/deletionBatch.controller');

const router = express.Router();

router.get(
  '/',
  auth(),
  authorize('deletionBatches.read'),
  validate(deletionBatchValidation.listBatches),
  deletionBatchController.list
);

router.get(
  '/:batchId',
  auth(),
  authorize('deletionBatches.read'),
  validate(deletionBatchValidation.getBatch),
  deletionBatchController.get
);

module.exports = router;
