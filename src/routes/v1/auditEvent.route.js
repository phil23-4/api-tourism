const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const auditEventValidation = require('../../validations/auditEvent.validation');
const auditEventController = require('../../controllers/auditEvent.controller');

const router = express.Router();

router.get('/', auth('manageUsers'), validate(auditEventValidation.list), auditEventController.list);

module.exports = router;
