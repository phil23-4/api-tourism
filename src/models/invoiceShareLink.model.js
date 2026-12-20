const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const invoiceShareLinkSchema = new Schema(
  {
    invoice: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    expiresAt: { type: Date, required: true, index: true },
    revokedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

invoiceShareLinkSchema.plugin(toJSON);
invoiceShareLinkSchema.plugin(paginate);

invoiceShareLinkSchema.index({ invoice: 1, createdAt: -1 });

const InvoiceShareLink = mongoose.model('InvoiceShareLink', invoiceShareLinkSchema);
module.exports = InvoiceShareLink;
