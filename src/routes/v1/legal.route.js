const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { publicAccessLimiter } = require('../../middlewares/rateLimiter');
const legalValidation = require('../../validations/legal.validation');
const legalController = require('../../controllers/legal.controller');

const router = express.Router();

router.get('/', publicAccessLimiter, legalController.listPublic);
router.post('/acceptances', auth(), validate(legalValidation.recordAcceptance), legalController.recordAcceptance);
router.get('/:kind', publicAccessLimiter, validate(legalValidation.kindParams), legalController.getPublic);

module.exports = router;
