const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');
const softDelete = require('./plugins/softDelete.plugin');

const profileSchema = Schema(
  {
    personal_info: {
      firstName: String,
      lastName: String,
      age: Number,
    },
    photo: {
      url: String,
      publicId: String,
    },
    contact_details: {
      phone: {
        mobile: String,
        work: String,
      },
      email: {
        personal: String,
        work: String,
      },
      social_media: {
        x: String,
        linkedin: String,
      },
    },
    emergency_contacts: [
      {
        name: {
          type: String,
        },
        relationship: {
          type: String,
        },
        phone: {
          type: String,
        },
        notes: String,
        _id: false,
      },
    ],
    profile_status: { type: Boolean, default: true, select: false, private: true },
    user: { type: mongoose.Schema.ObjectId, ref: 'User', required: [true, 'Profile must belong to a user.'], unique: true },
  },
  {
    timestamps: true,
  }
);

// add plugin that converts mongoose to json
profileSchema.plugin(toJSON);
profileSchema.plugin(paginate);
profileSchema.plugin(softDelete);

// QUERY MIDDLEWARE:
profileSchema.pre('countDocuments', function (next) {
  if (!this.getOptions().includeDeleted) this.where({ profile_status: { $ne: false } });
  next();
});

profileSchema.pre(/^find/, function (next) {
  //  this points to the current query
  if (!this.getOptions().includeDeleted) this.find({ profile_status: { $ne: false } });
  this.start = Date.now();
  next();
});
/**
 * @typedef Profile
 */
const Profile = mongoose.model('Profile', profileSchema);
module.exports = Profile;
