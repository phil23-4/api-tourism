const express = require('express');
const profileController = require('../../controllers/profile.controller');
const validate = require('../../middlewares/validate');
const auth = require('../../middlewares/auth');
const profileValidation = require('../../validations/profile.validation');
const { singleFile } = require('../../utils/multer');
const parseJsonFields = require('../../middlewares/parseJsonFields');
const uploadFiles = require('../../middlewares/upload');
const { uploadLimiter } = require('../../middlewares/rateLimiter');
const { TRANSFORMATIONS } = require('../../services/upload.service');

const router = express.Router({ mergeParams: true });

router
  .route('/')
  .get(auth('manageUser'), validate(profileValidation.getProfile), profileController.getProfile)
  .post(
    auth('manageUser'),
    uploadLimiter,
    singleFile('tourism/users', 'photo'),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.createProfile),
    uploadFiles({ transformation: TRANSFORMATIONS.userPhoto }),
    profileController.createProfile
  )
  .patch(
    auth('manageUser'),
    uploadLimiter,
    singleFile('tourism/users', 'photo'),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.updateProfile),
    uploadFiles({ transformation: TRANSFORMATIONS.userPhoto }),
    profileController.updateProfile
  )
  .delete(auth('manageUser'), validate(profileValidation.deleteProfile), profileController.deleteProfile);

// Canonical /v1/profiles/:profileId routes. The root routes above remain for
// the legacy /v1/users/:profileId/profile mount.
router
  .route('/:profileId')
  .get(auth('manageUser'), validate(profileValidation.getProfile), profileController.getProfile)
  .patch(
    auth('manageUser'),
    uploadLimiter,
    singleFile('tourism/users', 'photo'),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.updateProfile),
    uploadFiles({ transformation: TRANSFORMATIONS.userPhoto }),
    profileController.updateProfile
  )
  .delete(auth('manageUser'), validate(profileValidation.deleteProfile), profileController.deleteProfile);

module.exports = router;
