const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { deleteReason } = require('./common.validation');

const phone = Joi.object().keys({
  mobile: Joi.string().trim().max(40),
  work: Joi.string().trim().max(40),
});

const email = Joi.object().keys({
  personal: Joi.string().trim().lowercase().max(254).email(),
  work: Joi.string().trim().lowercase().max(254).email(),
});

const socialMedia = Joi.object().keys({
  x: Joi.string().trim().max(300),
  linkedin: Joi.string().trim().max(300),
});

const personalInfo = Joi.object().keys({
  firstName: Joi.string().trim().max(80),
  lastName: Joi.string().trim().max(80),
  age: Joi.number().integer().min(0).max(150),
});

const contactDetails = Joi.object().keys({
  phone,
  email,
  social_media: socialMedia,
});

const emergencyContact = Joi.object().keys({
  name: Joi.string().trim().max(80).required(),
  relationship: Joi.string().trim().max(80),
  phone: Joi.string().trim().max(40),
  notes: Joi.string().trim().max(500).allow(''),
});

const createProfile = {
  body: Joi.object().keys({
    personal_info: personalInfo,
    contact_details: contactDetails,
    emergency_contacts: Joi.array().items(emergencyContact).max(5),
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
    emergency_contacts: Joi.array().items(emergencyContact).max(5),
  }),
};

const deleteProfile = {
  ...deleteReason,
  params: Joi.object().keys({
    profileId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { createProfile, getProfile, updateProfile, deleteProfile };
