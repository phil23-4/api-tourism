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
const ApiError = require('../../utils/ApiError');

const PROFILE_PHOTO_MAX_BYTES = 4 * 1024 * 1024;

// Resolve the authenticated user's profile so the collection root routes and
// /me work without requiring the caller to know the profile id.
const resolveMyProfile = (req, res, next) => {
  // The legacy /v1/users/:profileId/profile mount already supplies the id.
  if (req.params.profileId) return next();
  const profile = req.user && req.user.profile;
  if (!profile) return next(new ApiError(404, 'Profile not found', true, '', 'PROFILE_NOT_FOUND'));
  req.params.profileId = (profile._id || profile).toString();
  return next();
};

const router = express.Router({ mergeParams: true });

router
  .route('/')
  .get(auth('manageUser'), resolveMyProfile, validate(profileValidation.getProfile), profileController.getProfile)
  .post(
    auth('manageUser'),
    uploadLimiter,
    singleFile('tourism/users', 'photo', { maxBytes: PROFILE_PHOTO_MAX_BYTES }),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.createProfile),
    uploadFiles({ transformation: TRANSFORMATIONS.userPhoto }),
    profileController.createProfile
  )
  .patch(
    auth('manageUser'),
    resolveMyProfile,
    uploadLimiter,
    singleFile('tourism/users', 'photo', { maxBytes: PROFILE_PHOTO_MAX_BYTES }),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.updateProfile),
    uploadFiles({ transformation: TRANSFORMATIONS.userPhoto }),
    profileController.updateProfile
  )
  .delete(auth('manageUser'), resolveMyProfile, validate(profileValidation.deleteProfile), profileController.deleteProfile);

router
  .route('/me')
  .get(auth('manageUser'), resolveMyProfile, validate(profileValidation.getProfile), profileController.getProfile)
  .patch(
    auth('manageUser'),
    resolveMyProfile,
    uploadLimiter,
    singleFile('tourism/users', 'photo', { maxBytes: PROFILE_PHOTO_MAX_BYTES }),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.updateProfile),
    uploadFiles({ transformation: TRANSFORMATIONS.userPhoto }),
    profileController.updateProfile
  )
  .delete(auth('manageUser'), resolveMyProfile, validate(profileValidation.deleteProfile), profileController.deleteProfile);

// Canonical /v1/profiles/:profileId routes. The root routes above remain for
// the legacy /v1/users/:profileId/profile mount.
router
  .route('/:profileId')
  .get(auth('manageUser'), validate(profileValidation.getProfile), profileController.getProfile)
  .patch(
    auth('manageUser'),
    uploadLimiter,
    singleFile('tourism/users', 'photo', { maxBytes: PROFILE_PHOTO_MAX_BYTES }),
    parseJsonFields(['personal_info', 'contact_details', 'emergency_contacts']),
    validate(profileValidation.updateProfile),
    uploadFiles({ transformation: TRANSFORMATIONS.userPhoto }),
    profileController.updateProfile
  )
  .delete(auth('manageUser'), validate(profileValidation.deleteProfile), profileController.deleteProfile);

module.exports = router;
