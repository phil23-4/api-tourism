const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON } = require('./plugins');

const savedReportViewSchema = new Schema(
  {
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reportKey: { type: String, required: true, trim: true, maxlength: 100, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    nameKey: { type: String, required: true, maxlength: 100 },
    parameters: { type: Schema.Types.Mixed, default: () => ({}) },
    definitionVersion: { type: Number, required: true, min: 1 },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true, minimize: false }
);

savedReportViewSchema.plugin(toJSON);

savedReportViewSchema.index(
  { owner: 1, reportKey: 1, nameKey: 1 },
  { unique: true, name: 'report_view_owner_report_name_unique' }
);
savedReportViewSchema.index(
  { owner: 1, reportKey: 1, isDefault: 1 },
  {
    unique: true,
    partialFilterExpression: { isDefault: true },
    name: 'report_view_owner_report_default_unique',
  }
);
savedReportViewSchema.index({ owner: 1, updatedAt: -1 });

const SavedReportView = mongoose.model('SavedReportView', savedReportViewSchema);
module.exports = SavedReportView;
