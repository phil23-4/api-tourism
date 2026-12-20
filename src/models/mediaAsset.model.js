const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const mediaAssetSchema = new Schema(
  {
    publicId: { type: String, required: true, unique: true, index: true },
    url: { type: String, required: true },
    format: { type: String, default: null },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    bytes: { type: Number, default: null },
    folder: { type: String, default: null, index: true },
    originalName: { type: String, default: null },
    altText: { type: String, trim: true, maxlength: 500, default: null },
    tags: { type: [String], default: [], index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    orphanedAt: { type: Date, default: null, index: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);

mediaAssetSchema.plugin(toJSON);
mediaAssetSchema.plugin(paginate);

mediaAssetSchema.index({ folder: 1, createdAt: -1 });
mediaAssetSchema.index({ createdAt: -1 });

const MediaAsset = mongoose.model('MediaAsset', mediaAssetSchema);
module.exports = MediaAsset;
