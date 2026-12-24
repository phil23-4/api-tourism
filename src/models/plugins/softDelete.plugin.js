const mongoose = require('mongoose');

const { Schema } = mongoose;

const softDelete = (schema) => {
  schema.add({
    deletedAt: { type: Date, default: null, index: true, private: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null, private: true },
    deletionBatchId: { type: String, default: null, index: true, private: true },
    deletionParent: { type: Schema.Types.ObjectId, default: null, private: true },
    deletionReason: { type: String, default: null, private: true },
    restoredAt: { type: Date, default: null, private: true },
    restoredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null, private: true },
    purgedAt: { type: Date, default: null, private: true },
    purgeClaimToken: { type: String, default: null, private: true },
    purgeClaimedAt: { type: Date, default: null, private: true },
    purgeClaimExpiresAt: { type: Date, default: null, private: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null, private: true },
  });

  const excludeDeleted = function () {
    if (this.getOptions && this.getOptions().includeDeleted) return;
    this.where({ deletedAt: null });
  };

  schema.pre(/^find/, excludeDeleted);
  schema.pre('countDocuments', excludeDeleted);
};

module.exports = softDelete;
