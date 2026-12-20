const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const supportMessageSchema = new Schema(
  {
    ticket: { type: Schema.Types.ObjectId, ref: 'SupportTicket', required: true, index: true },
    direction: { type: String, enum: ['inbound', 'outbound', 'internal'], required: true, index: true },
    channel: {
      type: String,
      enum: ['email', 'sms', 'whatsapp', 'phone', 'website', 'note'],
      default: 'email',
    },
    visibility: { type: String, enum: ['customer', 'internal'], default: 'customer' },
    author: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    authorName: { type: String, trim: true, maxlength: 150, default: null },
    from: { type: String, trim: true, maxlength: 254, default: null },
    to: { type: String, trim: true, maxlength: 254, default: null },
    subject: { type: String, trim: true, maxlength: 300, default: null },
    body: { type: String, required: true, maxlength: 50000 },
    notification: { type: Schema.Types.ObjectId, ref: 'Notification', default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

supportMessageSchema.plugin(toJSON);
supportMessageSchema.plugin(paginate);

supportMessageSchema.index({ ticket: 1, createdAt: 1 });

const SupportMessage = mongoose.model('SupportMessage', supportMessageSchema);
module.exports = SupportMessage;
