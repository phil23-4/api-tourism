const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const userAnnouncementValidation = require('../../validations/userAnnouncement.validation');
const userAnnouncementController = require('../../controllers/userAnnouncement.controller');

const router = express.Router();

router.use(auth());

router.get('/', validate(userAnnouncementValidation.list), userAnnouncementController.list);
router.post('/:announcementId/read', validate(userAnnouncementValidation.markRead), userAnnouncementController.markRead);

module.exports = router;
