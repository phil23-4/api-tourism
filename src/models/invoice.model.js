const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const invoiceSchema = new Schema(
  {
    invoiceNumber: { type: String, required: true, unique: true, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    status: {
      type: String,
      enum: ['issued', 'partially_credited', 'credited', 'paid', 'void'],
      default: 'issued',
      index: true,
    },
    subtotalMinor: { type: Number, required: true, min: 0 },
    discountMinor: { type: Number, default: 0, min: 0 },
    totalMinor: { type: Number, required: true, min: 0 },
    amountPaidMinor: { type: Number, default: 0, min: 0 },
    creditedMinor: { type: Number, default: 0, min: 0 },
    balanceMinor: { type: Number, default: 0, min: 0 },
    lines: {
      type: [
        {
          description: { type: String, required: true, maxlength: 500 },
          quantity: { type: Number, default: 1, min: 0 },
          unitAmountMinor: { type: Number, default: 0 },
          totalMinor: { type: Number, default: 0 },
          kind: { type: String, enum: ['service', 'discount', 'adjustment'], default: 'service' },
        },
      ],
      default: [],
    },
    billingName: { type: String, trim: true, maxlength: 200, default: null },
    billingEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: null },
    dueAt: { type: Date, default: null },
    issuedAt: { type: Date, default: Date.now },
    paidAt: { type: Date, default: null },
    voidedAt: { type: Date, default: null },
    voidReason: { type: String, trim: true, maxlength: 500, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

invoiceSchema.plugin(toJSON);
invoiceSchema.plugin(paginate);

invoiceSchema.index(
  { booking: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['issued', 'partially_credited', 'credited', 'paid'] } },
    name: 'invoice_active_booking_unique',
  }
);
invoiceSchema.index({ issuedAt: -1 });

const Invoice = mongoose.model('Invoice', invoiceSchema);
module.exports = Invoice;
