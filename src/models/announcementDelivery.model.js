const mongoose = require('mongoose');

const { Schema } = mongoose;

const announcementDeliverySchema = new Schema(
  {
    announcement: { type: Schema.Types.ObjectId, ref: 'Announcement', required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    deliveredAt: { type: Date, default: Date.now, required: true },
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);

announcementDeliverySchema.index({ announcement: 1, user: 1 }, { unique: true, name: 'announcement_delivery_unique' });
announcementDeliverySchema.index({ user: 1, deliveredAt: -1, _id: -1 });
announcementDeliverySchema.index({ user: 1, readAt: 1 });

const AnnouncementDelivery = mongoose.model('AnnouncementDelivery', announcementDeliverySchema);
module.exports = AnnouncementDelivery;
