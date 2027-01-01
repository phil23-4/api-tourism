const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const guideValidation = require('../../validations/guide.validation');
const guideController = require('../../controllers/guide.controller');

const router = express.Router();

router.get('/', validate(guideValidation.listPublic), guideController.list);
router.get('/me', auth(), guideController.getMine);
router.put('/me', auth(), validate(guideValidation.updateMine), guideController.updateMine);
router.post('/me/verification', auth(), guideController.submitVerification);
router.get('/:guideId', validate(guideValidation.guideId), guideController.getPublic);

module.exports = router;
