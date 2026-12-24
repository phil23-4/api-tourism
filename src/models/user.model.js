const mongoose = require('mongoose');
const validator = require('validator');
const bcrypt = require('bcryptjs');
const config = require('../config/config');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');
const softDelete = require('./plugins/softDelete.plugin');

const notificationPreferencesSchema = new Schema(
  {
    bookingUpdates: { type: Boolean, default: true },
    reminders: { type: Boolean, default: true },
    reviewRequests: { type: Boolean, default: true },
    sms: { type: Boolean, default: false },
    whatsapp: { type: Boolean, default: false },
    marketing: { type: Boolean, default: false },
  },
  { _id: false }
);

const userSchema = Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      validate(value) {
        if (!validator.isEmail(value)) {
          throw new Error('Invalid email');
        }
      },
    },
    password: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      validate: [
        {
          validator(value) {
            return Boolean(value.match(/\d/) && value.match(/[a-zA-Z]/));
          },
          message: 'Password must contain at least one letter and one number',
        },
        {
          validator(value) {
            return Buffer.byteLength(String(value), 'utf8') <= 72;
          },
          message: 'Password must be at most 72 bytes',
        },
      ],
      private: true, // used by the toJSON plugin
    },
    passwordChangedAt: Date,
    role: {
      type: String,
      trim: true,
      match: /^[a-z][a-zA-Z0-9_-]{1,63}$/,
      default: 'user',
      index: true,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    pendingEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: null,
      validate: {
        validator(value) {
          return value === null || value === undefined || validator.isEmail(value);
        },
        message: 'Invalid pending email',
      },
    },
    pendingEmailRequestedAt: { type: Date, default: null },
    pendingEmailExpiresAt: { type: Date, default: null },
    notificationPreferences: {
      type: notificationPreferencesSchema,
      default: () => ({}),
      private: true,
    },
    active: { type: Boolean, default: true, select: false, private: true },
    profile: {
      type: mongoose.Schema.ObjectId,
      ref: 'Profile',
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// add plugin that converts mongoose to json
userSchema.plugin(toJSON);
userSchema.plugin(paginate);
userSchema.plugin(softDelete);

/**
 * Check if email is taken
 * @param {string} email - The user's email
 * @param {ObjectId} [excludeUserId] - The id of the user to be excluded
 * @returns {Promise<boolean>}
 */
userSchema.statics.isEmailTaken = async function (email, excludeUserId) {
  const user = await this.findOne({ email, _id: { $ne: excludeUserId } });
  return !!user;
};

/**
 * Check if password matches the user's password
 * @param {string} password
 * @returns {Promise<boolean>}
 */
userSchema.methods.isPasswordMatch = async function (password) {
  const user = this;
  return bcrypt.compare(password, user.password);
};

userSchema.pre('save', async function () {
  const user = this;
  if (user.isModified('password')) {
    user.password = await bcrypt.hash(user.password, config.auth.passwordHashCost);
  }
});

// Set passwordChangedAt field to the current time when the user change the password
userSchema.pre('save', function () {
  if (!this.isModified('password') || this.isNew) return;

  this.passwordChangedAt = Date.now() - 1000;
});

// QUERY MIDDLEWARE:
userSchema.pre('countDocuments', function () {
  if (!this.getOptions().includeDeleted) this.where({ active: { $ne: false } });
});

userSchema.pre(/^find/, function () {
  //  this points to the current query
  if (!this.getOptions().includeDeleted) this.find({ active: { $ne: false } });

  this.start = Date.now();
});

userSchema.pre(/^find/, function () {
  this.populate({
    path: 'profile',
    select: 'personal_info.firstName personal_info.lastName photo.url',
    match: { deletedAt: null },
  });
});
// // Check if user changed password after the token was issued
userSchema.methods.changedPasswordAfter = function (JWTTimestamp) {
  if (this.passwordChangedAt) {
    const changedTimestamp = parseInt(this.passwordChangedAt.getTime() / 1000, 10);
    return JWTTimestamp < changedTimestamp;
  }
  return false;
};

/**
 * @typedef User
 */
const User = mongoose.model('User', userSchema);

module.exports = User;
