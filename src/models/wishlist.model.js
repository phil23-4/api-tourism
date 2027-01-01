const mongoose = require('mongoose');
const { DISCOVERY_TARGET_TYPES } = require('../config/discovery');
const { toJSON, paginate } = require('./plugins');

const { Schema } = mongoose;

const wishlistItemSchema = new Schema(
  {
    targetType: { type: String, enum: DISCOVERY_TARGET_TYPES, required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    note: { type: String, trim: true, maxlength: 500, default: null },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const wishlistSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    nameKey: { type: String, required: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    items: { type: [wishlistItemSchema], default: [] },
  },
  { timestamps: true }
);

wishlistSchema.plugin(toJSON);
wishlistSchema.plugin(paginate);

wishlistSchema.index({ user: 1, nameKey: 1 }, { unique: true, name: 'wishlist_user_name_unique' });
wishlistSchema.index({ user: 1, updatedAt: -1, _id: -1 });

const Wishlist = mongoose.model('Wishlist', wishlistSchema);
module.exports = Wishlist;
