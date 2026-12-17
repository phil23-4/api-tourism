const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const TEMPLATE_STATUSES = ['draft', 'published', 'archived'];
const TEMPLATE_CHANNELS = ['email', 'sms', 'whatsapp'];

const notificationTemplateSchema = new Schema(
  {
    key: { type: String, required: true, trim: true, maxlength: 120, index: true },
    channel: { type: String, enum: TEMPLATE_CHANNELS, required: true, index: true },
    locale: { type: String, default: 'en', trim: true, maxlength: 20, index: true },
    version: { type: Number, required: true, min: 1 },
    status: { type: String, enum: TEMPLATE_STATUSES, default: 'draft', index: true },
    subject: { type: String, trim: true, maxlength: 300, default: null },
    text: { type: String, required: true, maxlength: 50000 },
    html: { type: String, maxlength: 200000, default: null },
    variables: { type: [String], default: [] },
    publishedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

notificationTemplateSchema.plugin(toJSON);
notificationTemplateSchema.plugin(paginate);

notificationTemplateSchema.index({ key: 1, channel: 1, locale: 1, version: 1 }, { unique: true });
notificationTemplateSchema.index(
  { key: 1, channel: 1, locale: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'published' },
    name: 'notification_template_one_published',
  }
);

notificationTemplateSchema.statics.STATUSES = TEMPLATE_STATUSES;
notificationTemplateSchema.statics.CHANNELS = TEMPLATE_CHANNELS;

const NotificationTemplate = mongoose.model('NotificationTemplate', notificationTemplateSchema);
module.exports = NotificationTemplate;
module.exports.TEMPLATE_STATUSES = TEMPLATE_STATUSES;
module.exports.TEMPLATE_CHANNELS = TEMPLATE_CHANNELS;
