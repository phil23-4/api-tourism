const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const depositScheduleSchema = new Schema(
  {
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    totalMinor: { type: Number, required: true, min: 1 },
    depositPercentage: { type: Number, required: true, min: 1, max: 99 },
    depositAmountMinor: { type: Number, required: true, min: 1 },
    depositPaidMinor: { type: Number, default: 0, min: 0 },
    balanceAmountMinor: { type: Number, required: true, min: 1 },
    balancePaidMinor: { type: Number, default: 0, min: 0 },
    depositDueAt: { type: Date, required: true },
    balanceDueAt: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['pending_deposit', 'deposit_paid', 'completed', 'cancelled'],
      default: 'pending_deposit',
      index: true,
    },
    depositPaidAt: { type: Date, default: null },
    balancePaidAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

depositScheduleSchema.plugin(toJSON);
depositScheduleSchema.plugin(paginate);

depositScheduleSchema.index({ status: 1, balanceDueAt: 1 });

const DepositSchedule = mongoose.model('DepositSchedule', depositScheduleSchema);
module.exports = DepositSchedule;
