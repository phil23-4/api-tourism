const mongoose = require('mongoose');
const { DISCOVERY_TARGET_TYPES } = require('../config/discovery');
const { toJSON } = require('./plugins');

const { Schema } = mongoose;

const RECENTLY_VIEWED_TTL_SECONDS = 90 * 24 * 60 * 60;

const recentlyViewedSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    targetType: { type: String, enum: DISCOVERY_TARGET_TYPES, required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    viewedAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false }
);

recentlyViewedSchema.plugin(toJSON);

recentlyViewedSchema.index(
  { user: 1, targetType: 1, targetId: 1 },
  { unique: true, name: 'recently_viewed_user_target_unique' }
);
recentlyViewedSchema.index({ user: 1, viewedAt: -1, _id: -1 });
recentlyViewedSchema.index(
  { viewedAt: 1 },
  { expireAfterSeconds: RECENTLY_VIEWED_TTL_SECONDS, name: 'recently_viewed_ttl' }
);

const RecentlyViewed = mongoose.model('RecentlyViewed', recentlyViewedSchema);
module.exports = RecentlyViewed;
module.exports.RECENTLY_VIEWED_TTL_SECONDS = RECENTLY_VIEWED_TTL_SECONDS;
