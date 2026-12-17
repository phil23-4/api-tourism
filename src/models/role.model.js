const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');
const { isKnownPermission } = require('../config/permissions');

const roleSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      match: /^[a-z][a-zA-Z0-9_-]{1,63}$/,
    },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 500, default: null },
    permissions: {
      type: [String],
      default: [],
      validate: {
        validator(value) {
          return (
            Array.isArray(value) &&
            new Set(value).size === value.length &&
            value.every((permission) => isKnownPermission(permission))
          );
        },
        message: 'permissions must be unique and use the permission catalogue',
      },
    },
    isSystem: { type: Boolean, default: false, index: true },
    version: { type: Number, default: 1, min: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

roleSchema.plugin(toJSON);
roleSchema.plugin(paginate);

roleSchema.index({ permissions: 1 });

const Role = mongoose.model('Role', roleSchema);
module.exports = Role;
