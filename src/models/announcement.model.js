const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const audienceSchema = new Schema(
  {
    roles: { type: [String], default: [] },
    userIds: { type: [Schema.Types.ObjectId], default: [] },
  },
  { _id: false }
);

const announcementSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, maxlength: 50000 },
    audience: { type: audienceSchema, default: () => ({}) },
    status: {
      type: String,
      enum: ['draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed'],
      default: 'draft',
      index: true,
    },
    scheduledAt: { type: Date, default: null, index: true },
    startedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    leaseOwner: { type: String, default: null },
    leaseExpiresAt: { type: Date, default: null },
    sentAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    recipientCount: { type: Number, default: 0, min: 0 },
    queuedCount: { type: Number, default: 0, min: 0 },
    lastError: { type: String, default: null, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

announcementSchema.plugin(toJSON);
announcementSchema.plugin(paginate);

announcementSchema.index({ status: 1, scheduledAt: 1 });
announcementSchema.index({ createdAt: -1 });

const Announcement = mongoose.model('Announcement', announcementSchema);
module.exports = Announcement;
