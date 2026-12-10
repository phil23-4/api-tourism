const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { deleteReason } = require('./common.validation');

const phone = Joi.object().keys({
  mobile: Joi.string(),
  work: Joi.string(),
});

const email = Joi.object().keys({
  personal: Joi.string().email(),
  work: Joi.string().email(),
});

const socialMedia = Joi.object().keys({
  x: Joi.string(),
  linkedin: Joi.string(),
});

const personalInfo = Joi.object().keys({
  firstName: Joi.string(),
  lastName: Joi.string(),
  age: Joi.number().integer().min(0).max(150),
});

const contactDetails = Joi.object().keys({
  phone,
  email,
  social_media: socialMedia,
});

const emergencyContact = Joi.object().keys({
  name: Joi.string(),
  relationship: Joi.string(),
  phone: Joi.string(),
  notes: Joi.string().allow(''),
});

const createProfile = {
  body: Joi.object().keys({
    personal_info: personalInfo,
    contact_details: contactDetails,
    emergency_contacts: Joi.array().items(emergencyContact),
  }),
};

const getProfile = {
  params: Joi.object().keys({
    profileId: Joi.string().custom(objectId).required(),
  }),
};

const updateProfile = {
  params: Joi.object().keys({
    profileId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    personal_info: personalInfo,
    contact_details: contactDetails,
    emergency_contacts: Joi.array().items(emergencyContact),
  }),
};

const deleteProfile = {
  ...deleteReason,
  params: Joi.object().keys({
    profileId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { createProfile, getProfile, updateProfile, deleteProfile };
