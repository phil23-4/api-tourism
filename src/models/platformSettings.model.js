const mongoose = require('mongoose');
const { Schema } = mongoose;
const { toJSON } = require('./plugins');
const { BUSINESS_HOURS_TIMEZONE, PLATFORM_SETTINGS_KEY } = require('../config/legal');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;
const WEB_URL_PATTERN = /^https?:\/\/\S+$/i;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const businessHoursEntrySchema = new Schema(
  {
    dayOfWeek: { type: Number, required: true, min: 1, max: 7 },
    open: { type: String, required: true, match: TIME_PATTERN },
    close: { type: String, required: true, match: TIME_PATTERN },
  },
  { _id: false }
);

const platformSettingsSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      enum: [PLATFORM_SETTINGS_KEY],
      default: PLATFORM_SETTINGS_KEY,
      unique: true,
      immutable: true,
    },
    legalName: { type: String, required: true, trim: true, maxlength: 200 },
    tradingName: { type: String, required: true, trim: true, maxlength: 200 },
    website: { type: String, required: true, trim: true, maxlength: 500, match: WEB_URL_PATTERN },
    supportWhatsApp: { type: String, required: true, trim: true, match: PHONE_PATTERN },
    supportEmail: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, match: EMAIL_PATTERN },
    dpoContact: {
      name: { type: String, trim: true, maxlength: 200, default: null },
      email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, match: EMAIL_PATTERN },
      phone: { type: String, trim: true, maxlength: 30, default: null },
    },
    businessHours: {
      timezone: { type: String, enum: [BUSINESS_HOURS_TIMEZONE], default: BUSINESS_HOURS_TIMEZONE },
      schedule: { type: [businessHoursEntrySchema], default: [] },
    },
    authorisedSignatory: {
      name: { type: String, required: true, trim: true, maxlength: 200 },
      title: { type: String, required: true, trim: true, maxlength: 200 },
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

platformSettingsSchema.plugin(toJSON);

platformSettingsSchema.pre('validate', function () {
  const schedule = this.businessHours && this.businessHours.schedule;
  if (!Array.isArray(schedule)) return;
  const seenDays = new Set();
  schedule.forEach((entry) => {
    if (entry.open >= entry.close) {
      this.invalidate('businessHours.schedule', 'Business hours must open before they close');
    }
    if (seenDays.has(entry.dayOfWeek)) {
      this.invalidate('businessHours.schedule', 'Business hours may define each weekday only once');
    }
    seenDays.add(entry.dayOfWeek);
  });
});

const PlatformSettings = mongoose.model('PlatformSettings', platformSettingsSchema);
module.exports = PlatformSettings;
