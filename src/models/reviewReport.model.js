const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const reviewReportSchema = new Schema(
  {
    review: { type: Schema.Types.ObjectId, ref: 'Review', required: true, index: true },
    reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reason: {
      type: String,
      enum: ['spam', 'abuse', 'off_topic', 'false_information', 'other'],
      required: true,
    },
    details: { type: String, trim: true, maxlength: 1000, default: null },
    status: {
      type: String,
      enum: ['pending', 'resolved', 'dismissed'],
      default: 'pending',
      index: true,
    },
    resolution: { type: String, trim: true, maxlength: 1000, default: null },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

reviewReportSchema.plugin(toJSON);
reviewReportSchema.plugin(paginate);

// One report per reporter per review keeps duplicate submissions idempotent at
// the storage layer.
reviewReportSchema.index({ review: 1, reporter: 1 }, { unique: true });
reviewReportSchema.index({ status: 1, createdAt: 1 });

const ReviewReport = mongoose.model('ReviewReport', reviewReportSchema);
module.exports = ReviewReport;
