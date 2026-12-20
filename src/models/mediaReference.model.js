const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const RESOURCE_TYPES = ['tour', 'attraction', 'destination', 'profile'];

const mediaReferenceSchema = new Schema(
  {
    asset: { type: Schema.Types.ObjectId, ref: 'MediaAsset', required: true, index: true },
    resourceType: { type: String, enum: RESOURCE_TYPES, required: true, index: true },
    resourceId: { type: Schema.Types.ObjectId, required: true, index: true },
    field: { type: String, required: true, trim: true, maxlength: 50 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

mediaReferenceSchema.plugin(toJSON);
mediaReferenceSchema.plugin(paginate);

mediaReferenceSchema.index(
  { asset: 1, resourceType: 1, resourceId: 1, field: 1 },
  { unique: true, name: 'media_reference_target_unique' }
);
mediaReferenceSchema.index({ resourceType: 1, resourceId: 1, field: 1 });

const MediaReference = mongoose.model('MediaReference', mediaReferenceSchema);
module.exports = MediaReference;
module.exports.RESOURCE_TYPES = RESOURCE_TYPES;
