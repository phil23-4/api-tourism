const express = require('express');
const { publicAccessLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const userInvoiceValidation = require('../../validations/userInvoice.validation');
const publicInvoiceController = require('../../controllers/publicInvoice.controller');

const router = express.Router();

router.get('/:token', publicAccessLimiter, validate(userInvoiceValidation.publicToken), publicInvoiceController.get);

module.exports = router;
