const mongoose = require('mongoose');
const { GUIDE_PROFILE_TYPES, GUIDE_VERIFICATION_STATUSES, GUIDE_AVAILABILITY_STATUSES } = require('../config/discovery');
const { toJSON, paginate } = require('./plugins');

const { Schema } = mongoose;

const licenceSchema = new Schema(
  {
    number: { type: String, trim: true, maxlength: 100, default: null },
    authority: { type: String, trim: true, maxlength: 150, default: null },
    issuedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
  },
  { _id: false }
);

const availabilitySchema = new Schema(
  {
    status: { type: String, enum: GUIDE_AVAILABILITY_STATUSES, default: 'available' },
    availableFrom: { type: Date, default: null },
    availableUntil: { type: Date, default: null },
    notes: { type: String, trim: true, maxlength: 500, default: null },
  },
  { _id: false }
);

const verificationSchema = new Schema(
  {
    status: { type: String, enum: GUIDE_VERIFICATION_STATUSES, default: 'unsubmitted', index: true },
    submittedAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, trim: true, maxlength: 500, default: null },
  },
  { _id: false }
);

const guideProfileSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    profileType: { type: String, enum: GUIDE_PROFILE_TYPES, default: 'guide', index: true },
    displayName: { type: String, trim: true, maxlength: 100, default: null },
    bio: { type: String, trim: true, maxlength: 2000, default: null },
    licence: { type: licenceSchema, default: () => ({}) },
    languages: { type: [{ type: String, trim: true, maxlength: 50 }], default: [] },
    languageKeys: { type: [String], default: [] },
    specialties: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
    specialtyKeys: { type: [String], default: [] },
    availability: { type: availabilitySchema, default: () => ({}) },
    verification: { type: verificationSchema, default: () => ({}) },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

guideProfileSchema.plugin(toJSON);
guideProfileSchema.plugin(paginate);

guideProfileSchema.index({ 'verification.status': 1, profileType: 1, 'verification.reviewedAt': -1 });
guideProfileSchema.index({ languageKeys: 1 });
guideProfileSchema.index({ specialtyKeys: 1 });
guideProfileSchema.index({ 'availability.status': 1 });

const GuideProfile = mongoose.model('GuideProfile', guideProfileSchema);
module.exports = GuideProfile;
