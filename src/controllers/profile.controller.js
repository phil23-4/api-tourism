const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const catchAsync = require('../utils/catchAsync');
const { User, Profile } = require('../models');
const { factoryService, profileService, uploadService, softDeleteService, auditService } = require('../services');

const assertProfileAccess = (actor, profile) => {
  const isOwner = profile.user.toString() === actor.id.toString();
  if (!isOwner && actor.role !== 'admin') {
    throw new ApiError(httpStatus.FORBIDDEN, 'You are not the profile owner!');
  }
  return Boolean(actor.role === 'admin' && !isOwner);
};

/**
 * @desc      Create New User Profile
 * @param     { Object } req - Request object
 * @param     { Object } res - Response object
 * @property  { Object } req.body - Body object data
 * @returns   { JSON } - A JSON object representing the status and user
 */
const createProfile = catchAsync(async (req, res) => {
  req.body = req.body || {};
  // Ownership is always derived from the authenticated user, never from the body.
  req.body.user = req.user.id;
  req.body.createdBy = req.user.id;
  if (req.file) {
    req.body.photo = {
      url: req.file.path,
      publicId: req.file.filename,
    };
  }

  const newProfile = await profileService.createProfile(req.body);
  // Commit the asset before the secondary link write; if the link fails the
  // profile still references a valid photo and can be repaired.
  req.uploadCommitted = true;
  await factoryService.updateDocById(User, req.user.id, { profile: newProfile._id });
  res.status(httpStatus.CREATED).json({ status: 'success', newProfile });
});

/**
 * @desc      Get Profile Using It's ID Controller
 * @param     { Object } req - Request object
 * @param     { Object } res - Response object
 * @property  { String } req.params.profileId - Profile ID
 * @returns   { JSON } - A JSON object representing the status, and profile
 */
const getProfile = catchAsync(async (req, res) => {
  const profile = await factoryService.getDocById(Profile, req.params.profileId);
  if (!profile) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Profile not found');
  }
  assertProfileAccess(req.user, profile);
  res.status(httpStatus.OK).json({ status: 'success', data: profile });
});

/**
 * @desc      Update LoggedIn User Profile Controller
 * @param     { Object } req - Request object
 * @param     { Object } res - Response object
 * @property  { Object } req.body - Body object data
 * @property  { Object } req.params.profileId - An object contains logged in user profile
 * @returns   { JSON } - A JSON object representing the status, and user data
 */
const updateProfile = catchAsync(async (req, res) => {
  req.body = req.body || {};
  // Never allow a profile to be reassigned through the update body.
  delete req.body.user;
  if (req.file) {
    req.body.photo = {
      url: req.file.path,
      publicId: req.file.filename,
    };
  }
  const profile = await factoryService.getDocById(Profile, req.params.profileId);
  if (!profile) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Profile not found');
  }
  const adminOverride = assertProfileAccess(req.user, profile);
  // const updateData = pick(req.body, ['personal_info.firstName', 'personal_info.lastName', 'personal_info.age', 'photo']);

  const updatedProfile = await factoryService.updateDoc(Profile, req.params.profileId, req.body);
  req.uploadCommitted = true;
  await uploadService.removeReplacedAssets(
    uploadService.collectAssets(profile),
    uploadService.collectAssets(updatedProfile)
  );
  await auditService.recordAuditSafe({
    action: 'profile.updated',
    resourceType: 'profile',
    resourceId: updatedProfile._id,
    actor: req.user,
    requestId: req.id,
    metadata: { adminOverride, ownerId: profile.user },
  });
  res.status(httpStatus.OK).json({ status: 'success', data: updatedProfile });
});

/**
 * @desc      Delete Profile Using It's ID Controller
 * @param     { Object } req - Request object
 * @param     { Object } res - Response object
 * @property  { String } req.params.profileId - Profile ID
 * @returns   { JSON } - An empty JSON object
 */
const deleteProfile = catchAsync(async (req, res) => {
  const profile = await factoryService.getDocById(Profile, req.params.profileId);
  if (!profile) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Profile not found');
  }
  assertProfileAccess(req.user, profile);
  const result = await softDeleteService.deleteResource({
    type: 'profile',
    id: req.params.profileId,
    actor: req.user,
    reason: (req.body && req.body.reason) || req.query.reason,
    requestId: req.id,
  });
  res.set('X-Deletion-Batch-Id', result.batchId).status(httpStatus.NO_CONTENT).send();
});

module.exports = { createProfile, getProfile, updateProfile, deleteProfile };
