const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const guideValidation = require('../../validations/guide.validation');
const guideAdminController = require('../../controllers/guideAdmin.controller');

const router = express.Router();

router.use(auth('manageGuides'));

router.get('/', validate(guideValidation.listAdmin), guideAdminController.list);
router.post('/:guideId/verify', validate(guideValidation.verify), guideAdminController.verify);
router.post('/:guideId/reject', validate(guideValidation.decision), guideAdminController.reject);
router.post('/:guideId/suspend', validate(guideValidation.decision), guideAdminController.suspend);

module.exports = router;
