const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { authenticatedApiLimiter } = require('../../middlewares/rateLimiter');
const restoreRequestValidation = require('../../validations/restoreRequest.validation');
const restoreRequestController = require('../../controllers/restoreRequest.controller');

const router = express.Router();

router
  .route('/')
  .post(auth(), validate(restoreRequestValidation.create), restoreRequestController.create)
  .get(auth('manageUsers'), authenticatedApiLimiter, validate(restoreRequestValidation.list), restoreRequestController.list);

router.get('/mine', auth(), validate(restoreRequestValidation.mine), restoreRequestController.listMine);

router.delete('/:requestId', auth(), validate(restoreRequestValidation.cancel), restoreRequestController.cancel);

router.patch('/:requestId', auth('manageUsers'), validate(restoreRequestValidation.decide), restoreRequestController.decide);

router.get(
  '/deleted',
  auth('manageUsers'),
  validate(restoreRequestValidation.listDeleted),
  restoreRequestController.listDeleted
);

router.get(
  '/deleted/:resourceType/:id',
  auth('manageUsers'),
  validate(restoreRequestValidation.purge),
  restoreRequestController.getDeleted
);

router.delete(
  '/purge/:resourceType/:id',
  auth('manageUsers'),
  validate(restoreRequestValidation.purge),
  restoreRequestController.purge
);

module.exports = router;
