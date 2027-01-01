const mongoose = require('mongoose');

const { Schema } = mongoose;

const schemaMigrationSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, index: true },
    checksum: { type: String, required: true },
    appliedAt: { type: Date, required: true, default: Date.now },
    durationMs: { type: Number, default: 0, min: 0 },
    executedBy: { type: String, default: null },
  },
  { timestamps: true }
);

const SchemaMigration = mongoose.model('SchemaMigration', schemaMigrationSchema);
module.exports = SchemaMigration;
