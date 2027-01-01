const mongoose = require('mongoose');
const { DISCOVERY_TARGET_TYPES } = require('../config/discovery');
const { toJSON, paginate } = require('./plugins');

const { Schema } = mongoose;

const favouriteSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    targetType: { type: String, enum: DISCOVERY_TARGET_TYPES, required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

favouriteSchema.plugin(toJSON);
favouriteSchema.plugin(paginate);

favouriteSchema.index({ user: 1, targetType: 1, targetId: 1 }, { unique: true, name: 'favourite_user_target_unique' });
favouriteSchema.index({ user: 1, createdAt: -1, _id: -1 });

const Favourite = mongoose.model('Favourite', favouriteSchema);
module.exports = Favourite;
