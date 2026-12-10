const express = require('express');
const profileController = require('../../controllers/profile.controller');
const validate = require('../../middlewares/validate');
const auth = require('../../middlewares/auth');
const profileValidation = require('../../validations/profile.validation');
const { singleFile } = require('../../utils/multer');
const parseJsonFields = require('../../middlewares/parseJsonFields');

const router = express.Router({ mergeParams: true });

router
  .route('/')
  .get(auth('manageUser'), validate(profileValidation.getProfile), profileController.getProfile)
  .post(
    auth('manageUser'),
    singleFile('tourism/users', 'photo'),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.createProfile),
    profileController.createProfile
  )
  .patch(
    auth('manageUser'),
    singleFile('tourism/users', 'photo'),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.updateProfile),
    profileController.updateProfile
  )
  .delete(auth('manageUser'), validate(profileValidation.deleteProfile), profileController.deleteProfile);

module.exports = router;
