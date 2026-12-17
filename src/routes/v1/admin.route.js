const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const adminValidation = require('../../validations/admin.validation');
const adminController = require('../../controllers/admin.controller');

const router = express.Router();

router.get('/summary', auth('manageUsers'), adminController.getSummary);
router.get(
  '/notifications',
  auth('manageUsers'),
  validate(adminValidation.getNotifications),
  adminController.getNotifications
);

module.exports = router;
