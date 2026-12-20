const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const creditNoteSchema = new Schema(
  {
    creditNoteNumber: { type: String, required: true, unique: true, index: true },
    invoice: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    reason: { type: String, trim: true, maxlength: 500, required: true },
    status: { type: String, enum: ['issued', 'void'], default: 'issued', index: true },
    issuedAt: { type: Date, default: Date.now },
    voidedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

creditNoteSchema.plugin(toJSON);
creditNoteSchema.plugin(paginate);

const CreditNote = mongoose.model('CreditNote', creditNoteSchema);
module.exports = CreditNote;
