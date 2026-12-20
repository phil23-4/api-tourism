const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const requesterSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 150, default: null },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: null },
    phone: { type: String, trim: true, maxlength: 40, default: null },
  },
  { _id: false }
);

const supportTicketSchema = new Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    source: {
      type: String,
      enum: ['contact', 'booking_inquiry', 'email', 'admin', 'other'],
      default: 'contact',
      index: true,
    },
    subject: { type: String, required: true, trim: true, maxlength: 200 },
    status: {
      type: String,
      enum: ['new', 'open', 'pending', 'resolved', 'closed'],
      default: 'new',
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'normal', 'high', 'urgent'],
      default: 'normal',
      index: true,
    },
    requester: { type: requesterSchema, default: () => ({}) },
    user: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', default: null, index: true },
    tour: { type: Schema.Types.ObjectId, ref: 'Tour', default: null, index: true },
    assignee: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    tags: { type: [String], default: [] },
    lastMessageAt: { type: Date, default: null, index: true },
    lastInboundAt: { type: Date, default: null },
    firstResponseAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

supportTicketSchema.plugin(toJSON);
supportTicketSchema.plugin(paginate);

supportTicketSchema.index({ status: 1, updatedAt: -1 });
supportTicketSchema.index({ assignee: 1, status: 1, updatedAt: -1 });
supportTicketSchema.index({ 'requester.email': 1, createdAt: -1 });
supportTicketSchema.index({ createdAt: -1 });

const SupportTicket = mongoose.model('SupportTicket', supportTicketSchema);
module.exports = SupportTicket;
